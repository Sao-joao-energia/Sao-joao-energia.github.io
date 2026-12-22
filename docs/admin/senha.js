'use strict';
const sb=supabase.createClient('https://sjyopwvsfzplrbgkfsiu.supabase.co','sb_publishable_cCElVvFsjiAqYUNllCRTkw_C8neo8y4');
const form=document.getElementById('troca'), msg=document.getElementById('msg'), atual=document.getElementById('atual'), nova=document.getElementById('nova'), confirmar=document.getElementById('confirmar');
function informar(t,erro=false){msg.className=erro?'msg err':'msg';msg.textContent=t;}
async function autorizado(){const {data,error}=await sb.auth.getUser();if(error||!data.user)return false;const {data:a,error:e}=await sb.from('portal_admins').select('user_id').eq('user_id',data.user.id).maybeSingle();return !e&&!!a;}
(async()=>{try{if(!await autorizado()){location.replace('login.html');return}informar('');form.hidden=false;}catch{informar('Não foi possível verificar o acesso. Atualize a página.',true)}})();
document.getElementById('exibir').onchange=e=>{for(const el of [atual,nova,confirmar])el.type=e.target.checked?'text':'password';};
form.addEventListener('submit',async e=>{
 e.preventDefault(); if(nova.value!==confirmar.value){informar('As novas senhas não coincidem.',true);return}
 if(nova.value===atual.value||nova.value.length<14||new TextEncoder().encode(nova.value).length>72){informar('Escolha uma senha diferente da atual, com pelo menos 14 caracteres e até 72 bytes.',true);return}
 const b=form.querySelector('button[type=submit]');b.disabled=true;informar('Alterando senha...');
 try {
  if(!await autorizado()){location.replace('login.html');return}
  const {error}=await sb.auth.updateUser({password:nova.value,current_password:atual.value});
  if(error){informar('Não foi possível alterar a senha. Verifique a senha atual e escolha uma nova senha válida.',true);return}
  form.reset();form.hidden=true;informar('Senha alterada. Entre novamente com a nova senha.');
  await sb.auth.signOut({scope:'global'});
  location.replace('login.html');
 }catch{informar('Não foi possível concluir. Se a senha já foi alterada, entre novamente.',true);}
 finally{atual.value=nova.value=confirmar.value='';b.disabled=false;}
});
