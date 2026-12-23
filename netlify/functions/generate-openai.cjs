const crypto=require('node:crypto');
exports.handler=async(event)=>{
 const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Headers':'Content-Type,X-Dani-Access','Access-Control-Allow-Methods':'POST, OPTIONS'};
 const h=Object.fromEntries(Object.entries(event.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));
 const allowed=process.env.DANI_ALLOWED_ORIGIN;if(allowed&&h.origin===allowed)headers['Access-Control-Allow-Origin']=allowed;
 const reply=(statusCode,body)=>({statusCode,headers,body:JSON.stringify(body)});
 if(event.httpMethod==='OPTIONS')return {statusCode:204,headers,body:''};
 if(event.httpMethod!=='POST')return reply(405,{error:'Método não permitido.'});
 const required=Buffer.from(process.env.DANI_ACCESS_CODE||''),given=Buffer.from(h['x-dani-access']||'');
 if(!required.length||required.length!==given.length||!crypto.timingSafeEqual(required,given))return reply(401,{error:'Código de acesso inválido.'});
 const apiKey=process.env.OPENAI_API_KEY,model=process.env.OPENAI_MODEL;
 if(!apiKey||!model)return reply(503,{error:'Configure OPENAI_API_KEY e OPENAI_MODEL no Netlify. O plano ChatGPT Go não é uma chave de API.'});
 let b;try{b=JSON.parse(event.body||'{}')}catch{return reply(400,{error:'JSON inválido.'})}
 if(typeof b.prompt!=='string'||!b.prompt.trim()||b.prompt.length>120000)return reply(400,{error:'Prompt ausente ou maior que 120 mil caracteres.'});
 try{
  const r=await fetch('https://api.openai.com/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({model,messages:[{role:'system',content:'Você é um assistente de preparação para concursos. Entregue somente um objeto JSON válido conforme a estrutura solicitada, sem Markdown. Respeite os limites do edital e não invente fontes.'},{role:'user',content:b.prompt}],response_format:{type:'json_object'},max_completion_tokens:6000}),signal:AbortSignal.timeout(25000)});
  if(!r.ok){const code=r.status;return reply(code===429?429:502,{error:'OpenAI HTTP '+code+'. '+(code===429?'Limite ou créditos da API atingidos; confira seu painel da OpenAI.':code===401||code===403?'Confira a chave, projeto e permissões.':code===400?'Confira as capacidades do modelo configurado.':'Serviço indisponível ou modelo não habilitado.')})}
  const data=await r.json(),choice=data.choices?.[0];if(!choice||choice.finish_reason!=='stop'||!choice.message?.content)return reply(502,{error:'Resposta incompleta da OpenAI; tente um lote menor.'});
  let result;try{result=JSON.parse(choice.message.content)}catch{return reply(502,{error:'A OpenAI não retornou JSON válido.'})}
  return reply(200,{result});
 }catch(e){return reply(502,{error:e.name==='TimeoutError'||e.name==='AbortError'?'Tempo de espera da OpenAI excedido.':'Falha na conexão com a OpenAI.'})}
};
