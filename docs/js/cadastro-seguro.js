(() => {
  "use strict";
  const form = document.getElementById("form-pf") || document.getElementById("form-pj");
  if (!form) return;
  const msg = document.getElementById("mensagem-formulario");
  const status = document.getElementById("turnstile-status");
  const btn = form.querySelector('button[type=submit]');
  const tipo = form.id === "form-pf" ? "PF" : "PJ";
  const fileField = tipo === "PF" ? "curriculo" : "portfolio";
  const endpoint = "https://sjyopwvsfzplrbgkfsiu.supabase.co/functions/v1/portal-cadastro";
  const key = "sb_publishable_cCElVvFsjiAqYUNllCRTkw_C8neo8y4";
  let token = "", busy = false;
  function setStatus(text) { status.textContent = text; }
  function toggle() { btn.disabled = busy || !token; btn.textContent = busy ? "Enviando..." : "Enviar cadastro"; }
  function message(text, success = false) {
    msg.replaceChildren();
    const box = document.createElement("div");
    box.className = success ? "alert alert-success" : "alert alert-error";
    if (success) box.style.cssText = "padding:22px;border-radius:10px;background:#ecfdf3;border:1px solid #86efac;margin-bottom:25px";
    box.textContent = text;
    msg.append(box);
    msg.scrollIntoView({behavior:"smooth",block:"center"});
  }
  window.portalCaptchaOk = value => { token = value; setStatus("Verificação de segurança concluída."); toggle(); };
  window.portalCaptchaExpired = () => { token = ""; setStatus("Renovando a verificação de segurança…"); toggle(); };
  window.portalCaptchaError = () => { token = ""; setStatus("Não foi possível carregar a verificação. Se persistir, recarregue a página."); toggle(); };
  const resetCaptcha = () => { token = ""; toggle(); setStatus("Aguardando a verificação de segurança…"); try { window.turnstile?.reset(); } catch {} };
  toggle();
  if (tipo === "PF") {
    const profissao = document.getElementById("profissao");
    const outra = document.getElementById("outra_profissao");
    const grupo = document.getElementById("outroGrupo");
    const syncProf = () => {const ativo = profissao.value === "Outros"; grupo.hidden = !ativo; outra.disabled = !ativo; outra.required = ativo;};
    profissao.addEventListener("change",syncProf);
    form.addEventListener("reset",()=>setTimeout(syncProf,0));
    syncProf();
  }
  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (busy) return;
    if (!token) { message("Conclua a verificação de segurança antes de enviar."); return; }
    const fd = new FormData(form);
    const file = fd.get(fileField);
    if (!file || !file.size) { message("Selecione o arquivo obrigatório."); return; }
    if (file.size > 5*1024*1024) { message("O arquivo deve ter no máximo 5 MB."); return; }
    if (!/\.(pdf|docx)$/i.test(file.name)) { message("Envie somente arquivos PDF ou DOCX."); return; }
    if (!document.getElementById("consentimento").checked) { message("Aceite o termo de consentimento."); return; }
    fd.set("tipo",tipo);
    fd.set("cf-turnstile-response",token);
    busy=true; toggle(); msg.replaceChildren();
    try {
      const resp=await fetch(endpoint,{method:"POST",headers:{apikey:key},body:fd,credentials:"omit"});
      const result=await resp.json().catch(()=>null);
      if (!resp.ok || !result?.ok) {
        message(typeof result?.message === "string" ? result.message : "Não foi possível concluir o cadastro. Tente novamente.");
      } else {
        form.reset();
        message(tipo==="PF"?"Cadastro realizado com sucesso! Seus dados e currículo foram enviados para o banco de talentos.":"Cadastro realizado com sucesso! Os dados da empresa e o portfólio foram enviados.",true);
      }
    } catch {
      message("Não foi possível conectar ao serviço de cadastro. Confira sua conexão e tente novamente.");
    } finally {busy=false;resetCaptcha();}
  });
})();