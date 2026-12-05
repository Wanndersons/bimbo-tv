import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({ok:false,error:"Método não permitido"},405);
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 const auth=req.headers.get("Authorization")||""; const jwt=auth.replace(/^Bearer\s+/i,"");
 if(!url||!key||!jwt)return json({ok:false,error:"Sessão ausente ou configuração incompleta."},401);
 const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:{user},error:userErr}=await admin.auth.getUser(jwt);
 if(userErr||!user)return json({ok:false,error:"Sessão inválida."},401);
 let body:any;try{body=await req.json()}catch{return json({ok:false,error:"JSON inválido."},400)}
 const action=String(body.action||"register");
 const {data:adm}=await admin.from("administradores").select("ativo").eq("id",user.id).maybeSingle();
 const isAdmin=adm?.ativo===true;
 if(action==="register"){
  const deviceId=String(body.device_id||"");
  if(!/^[a-f0-9-]{36}$/i.test(deviceId))return json({ok:false,error:"Identificador deste aparelho inválido."},400);
  const {data:client,error:clientErr}=await admin.from("clientes").select("auth_user_id,status,validade,limite_dispositivos").eq("auth_user_id",user.id).maybeSingle();
  if(clientErr||!client)return json({ok:false,error:"Cliente não encontrado."},404);
  if(String(client.status||"").toLowerCase()!=="ativo"||!client.validade||new Date(client.validade).getTime()<=Date.now())return json({ok:false,error:"Assinatura bloqueada ou vencida."},403);
  const {data:existing}=await admin.from("bimbo_devices").select("id,status").eq("cliente_auth_user_id",user.id).eq("device_id",deviceId).maybeSingle();
  if(existing?.status==="bloqueado")return json({ok:false,error:"Este aparelho foi bloqueado pelo administrador."},403);
  if(!existing){
   const {count,error:countErr}=await admin.from("bimbo_devices").select("id",{count:"exact",head:true}).eq("cliente_auth_user_id",user.id).eq("status","ativo");
   if(countErr)return json({ok:false,error:"Não foi possível verificar o limite de aparelhos."},500);
   if((count||0)>=Math.max(1,Number(client.limite_dispositivos)||1))return json({ok:false,error:"Limite de aparelhos atingido. Fale com o suporte BIMBO TV."},403);
   const {error:insertErr}=await admin.from("bimbo_devices").insert({cliente_auth_user_id:user.id,device_id:deviceId,nome:String(body.device_name||"Smart TV / Navegador").slice(0,100),mac_address:null,status:"ativo",last_seen_at:new Date().toISOString()});
   if(insertErr)return json({ok:false,error:"Falha ao registrar aparelho: "+insertErr.message},500);
  }else await admin.from("bimbo_devices").update({last_seen_at:new Date().toISOString()}).eq("id",existing.id);
  return json({ok:true,device_id:deviceId,status:"ativo",message:"Aparelho autorizado."});
 }
 if(!isAdmin)return json({ok:false,error:"Somente administrador pode gerenciar aparelhos."},403);
 if(action==="list"){
  const {data,error}=await admin.from("bimbo_devices").select("id,cliente_auth_user_id,device_id,nome,mac_address,status,created_at,last_seen_at").order("created_at",{ascending:false});
  if(error)return json({ok:false,error:error.message},500);
  const ids=[...new Set((data||[]).map((d:any)=>d.cliente_auth_user_id))];
  const {data:clients,error:clientsError}=ids.length?await admin.from("clientes").select("auth_user_id,nome,whatsapp").in("auth_user_id",ids):{data:[],error:null};
  if(clientsError)return json({ok:false,error:clientsError.message},500);
  const byId=new Map((clients||[]).map((c:any)=>[c.auth_user_id,c]));
  return json({ok:true,devices:(data||[]).map((d:any)=>({...d,clientes:byId.get(d.cliente_auth_user_id)||null}))});
 }
 if(action==="set_status"){
  const id=String(body.id||""),status=String(body.status||"");
  if(!id||!["ativo","bloqueado"].includes(status))return json({ok:false,error:"Ação inválida."},400);
  const {error}=await admin.from("bimbo_devices").update({status}).eq("id",id);
  if(error)return json({ok:false,error:error.message},500);return json({ok:true});
 }
 return json({ok:false,error:"Ação desconhecida."},400);
});
