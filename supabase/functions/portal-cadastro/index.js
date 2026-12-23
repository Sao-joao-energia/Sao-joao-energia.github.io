import { createClient } from "npm:@supabase/supabase-js@2.121.0";

const ORIGIN = "https://sao-joao-energia.github.io";
const HOST = "sao-joao-energia.github.io";
const MAX_FILE = 5 * 1024 * 1024;
const MAX_BODY = MAX_FILE + 256 * 1024;
const bucket = "documentos";
const UF = new Set("AC AL AP AM BA CE DF ES GO MA MT MS PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "));
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
  "Access-Control-Allow-Headers": "apikey, content-type",
  "Access-Control-Max-Age": "600",
  "Vary": "Origin",
  "Cache-Control": "no-store",
};
class Invalid extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function response(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
}
function serverKey() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keys) { try { const key = JSON.parse(keys).default; if (typeof key === "string" && key) return key; } catch {} }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
}
function settings() {
  const turnstile = Deno.env.get("TURNSTILE_SECRET_KEY");
  const key = serverKey();
  const url = Deno.env.get("SUPABASE_URL");
  if (!turnstile || !key || !url) throw new Invalid("Serviço temporariamente indisponível. Tente novamente mais tarde.", 503);
  return {turnstile, key, url};
}
async function boundedForm(req) {
  const type = req.headers.get("content-type") || "";
  if (!type.toLowerCase().startsWith("multipart/form-data;")) throw new Invalid("Formato de envio inválido.");
  const length = Number(req.headers.get("content-length") || 0);
  if (length > MAX_BODY) throw new Invalid("O anexo deve ter no máximo 5 MB.", 413);
  if (!req.body) throw new Invalid("Envio vazio.");
  const reader = req.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); throw new Invalid("O anexo deve ter no máximo 5 MB.", 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return await new Response(bytes, {headers: {"content-type": type}}).formData(); }
  catch { throw new Invalid("Não foi possível ler o formulário."); }
}
function field(fd, name, limit, required = false) {
  const values = fd.getAll(name);
  if (values.length > 1 || (values.length && typeof values[0] !== "string")) throw new Invalid("Campo inválido: " + name + ".");
  const value = String(values[0] || "").trim();
  if (value.length > limit || value.includes("\0") || (required && !value)) throw new Invalid("Confira o campo " + name.replaceAll("_", " ") + ".");
  return value || null;
}
function payloadFor(fd) {
  const tipo = field(fd, "tipo", 2, true);
  if (tipo !== "PF" && tipo !== "PJ") throw new Invalid("Tipo de cadastro inválido.");
  if (field(fd, "consentimento", 3, true) !== "on") throw new Invalid("Aceite o termo de consentimento.");
  const required = (n, l) => field(fd, n, l, true);
  const optional = (n, l) => field(fd, n, l);
  const estado = required("estado", 2).toUpperCase();
  const email = required("email", 320);
  if (!UF.has(estado) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Invalid("Confira o estado e o e-mail.");
  const p = {
    tipo, razao_social: required(tipo === "PF" ? "nome" : "razao_social", 300),
    cidade: required("municipio", 200), estado,
    telefone: required("telefone", 64), telefone_secundario: optional("telefone_secundario", 64),
    email, consentimento: true,
    consentimento_versao: tipo === "PF" ? "2026-10-adv-01" : "2026-10-pj-01",
    consentimento_em: new Date().toISOString(),
  };
  if (tipo === "PF") {
    const faixa = required("faixa_etaria", 100);
    if (!["18+", "16-17", "14-15-aprendiz"].includes(faixa)) throw new Invalid("Confira a faixa etária.");
    p.faixa_etaria = faixa;
    p.area_interesse = required("area_interesse", 300);
    const profissao = required("profissao", 200);
    p.profissao = profissao === "Outros" ? required("outra_profissao", 150) : profissao;
    p.escolaridade = required("escolaridade", 200);
    p.experiencias = required("experiencias", 15000);
    p.cursos = optional("cursos", 10000);
    p.perfil_profissional = optional("perfil_profissional", 2000);
    if (p.perfil_profissional) {
      try { if (!["http:", "https:"].includes(new URL(p.perfil_profissional).protocol)) throw new Error(); }
      catch { throw new Invalid("Informe um link HTTP ou HTTPS válido."); }
    }
  } else {
    const cnpj = required("cnpj", 32);
    // Aceita CNPJ convencional e alfanumérico no formato oficial, com ou sem pontuação.
    const normalized = cnpj.replace(/[.\-/\s]/g, "").toUpperCase();
    if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(normalized)) throw new Invalid("Confira o CNPJ informado.");
    p.cpf_cnpj = cnpj;
    for (const [name, limit] of Object.entries({nome_fantasia:300,capital_social:100,regime_tributario:200,inscricao_estadual:100,inscricao_municipal:100,cep:32,endereco:500,complemento:300,observacoes:10000})) p[name] = optional(name, limit);
    p.contato_nome = required("contato_nome", 300);
    p.tipo_atividade = required("tipo_atividade", 300);
    p.setor_atividade = required("setor_atividade", 300);
  }
  return p;
}
function isPdf(bytes) {
  // PDF header must be present at the beginning; tolerate leading whitespace only.
  const header = new TextDecoder().decode(bytes.subarray(0, Math.min(1024, bytes.length)));
  return /^\s*%PDF-\d\.\d/.test(header);
}
function isDocx(bytes) {
  // Inspect ZIP central directory without decompressing or executing embedded content.
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4) return false;
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22, min = Math.max(0, bytes.length - 65557); i >= min; i--) {
    if (d.getUint32(i, true) === 0x06054b50 && i + 22 + d.getUint16(i+20,true) === bytes.length) { eocd=i; break; }
  }
  if (eocd < 0 || d.getUint16(eocd+4,true) || d.getUint16(eocd+6,true)) return false;
  const entries = d.getUint16(eocd+10,true);
  const dirSize = d.getUint32(eocd+12,true);
  let start = d.getUint32(eocd+16,true);
  const end = start + dirSize;
  if (!entries || entries > 10000 || end !== eocd) return false;
  const names = new Set();
  for (let i=0; i<entries; i++) {
    if (start + 46 > end || d.getUint32(start,true) !== 0x02014b50 || (d.getUint16(start+8,true) & 1)) return false;
    const n=d.getUint16(start+28,true), extra=d.getUint16(start+30,true), comment=d.getUint16(start+32,true);
    if (start + 46 + n + extra + comment > end) return false;
    const name = new TextDecoder().decode(bytes.subarray(start+46,start+46+n));
    if (name.startsWith("/") || name.split(/[\\/]/).includes("..") || /vbaProject\.bin$/i.test(name)) return false;
    names.add(name);
    start += 46+n+extra+comment;
  }
  return start === end && names.has("[Content_Types].xml") && names.has("_rels/.rels") && names.has("word/document.xml");
}
async function verifyToken(token, secret, expectedAction) {
  if (typeof token !== "string" || !token.trim() || token.length > 2048) throw new Invalid("Conclua a verificação de segurança e tente novamente.", 403);
  let result;
  try {
    const validation = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({secret, response:token}), signal:AbortSignal.timeout(10000),
    });
    if (!validation.ok) throw new Error();
    result = await validation.json();
  } catch { throw new Invalid("Verificação temporariamente indisponível. Tente novamente.",503); }
  if (result.success !== true || result.hostname !== HOST || result.action !== expectedAction) throw new Invalid("A verificação de segurança não foi aceita ou expirou. Tente novamente.",403);
}
Deno.serve(async req => {
  try {
    if (req.method === "OPTIONS") {
      if (req.headers.get("origin") !== ORIGIN) return response(403,{ok:false});
      return new Response(null,{status:204,headers:cors});
    }
    if (req.method === "GET") {
      // Readiness check; never responds with credentials or applicant information.
      settings();
      return response(200,{ok:true});
    }
    if (req.method !== "POST") return response(405,{ok:false});
    if (req.headers.get("origin") !== ORIGIN) return response(403,{ok:false,message:"Origem não autorizada."});
    const config = settings();
    const fd = await boundedForm(req);
    const p = payloadFor(fd);
    const fileName = p.tipo === "PF" ? "curriculo" : "portfolio";
    const files = fd.getAll(fileName);
    if (files.length !== 1 || !(files[0] instanceof File) || !files[0].size || files[0].size > MAX_FILE) throw new Invalid("Anexe um arquivo PDF ou DOCX de até 5 MB.");
    const file = files[0];
    const ext = file.name.split(".").pop()?.toLowerCase();
    if (ext !== "pdf" && ext !== "docx") throw new Invalid("Envie somente PDF ou DOCX.");
    await verifyToken(field(fd,"cf-turnstile-response",2048,true), config.turnstile, p.tipo === "PF" ? "cadastro_pf" : "cadastro_pj");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!(ext === "pdf" ? isPdf(bytes) : isDocx(bytes))) throw new Invalid("O conteúdo do anexo não corresponde a um PDF ou DOCX válido.");
    const contentType = ext === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const admin = createClient(config.url, config.key, {auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    p.submission_id = crypto.randomUUID();
    p.curriculo_path = "terceirizados/" + p.submission_id + "/" + fileName + "-" + Date.now() + "." + ext;
    const up = await admin.storage.from(bucket).upload(p.curriculo_path, bytes, {contentType,upsert:false});
    if (up.error) { console.error("portal_upload_failed"); return response(503,{ok:false,message:"Não foi possível enviar o anexo. Tente novamente."}); }
    const ins = await admin.from("terceirizados").insert(p);
    if (ins.error) {
      // Only remove this request's own new file; never change an existing registration.
      if (/^[0-9A-Z]{5}$/.test(ins.error.code || "")) {
        const removed = await admin.storage.from(bucket).remove([p.curriculo_path]);
        if (removed.error) console.error("portal_new_upload_cleanup_failed");
      }
      console.error("portal_insert_failed", /^[0-9A-Z]{5}$/.test(ins.error.code || "") ? ins.error.code : "unknown");
      return response(ins.error.code === "23505" ? 409 : 503,{ok:false,message:ins.error.code === "23505" ? "Já existe um cadastro associado a estes dados. Confira as informações." : "Não foi possível concluir o cadastro. Tente novamente."});
    }
    return response(200,{ok:true});
  } catch (e) {
    if (e instanceof Invalid) return response(e.status,{ok:false,message:e.message});
    console.error("portal_unexpected_error");
    return response(503,{ok:false,message:"Não foi possível concluir o cadastro. Tente novamente."});
  }
});
