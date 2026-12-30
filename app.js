/* ===================================================================
   LAMIC · Assinatura de Termos · app.js
   Painel da equipe: login, Atendimento, Dashboard e Configurações.
   =================================================================== */
"use strict";

let usuarioFb = null, perfil = null, authPronto = false, msgLogin = "";
let okLogin = false, emailLogin = "";   // aviso verde (senha nova, e-mail confirmado) e e-mail já preenchido no login
const ehAdmin = () => perfil && perfil.perfil === "ADMIN";
const ehAdminGeral = () => ehAdmin() && perfil.unidade === "TODAS";
const NOME_PERFIL = {ADMIN: "Administrador", SUPERVISORA: "Supervisora", ATENDENTE: "Colaborador"};
/* ---------- versão do sistema ----------
   Único lugar do número da versão (GT.VERSAO, o mesmo nome do Gestão TI). Aparece no rodapé
   das telas de entrada ("Sistema TI · vX.Y.Z", em telaEntrada).
   A cada versão nova (tag vX.Y.Z do PR), trocar aqui no mesmo commit. */
const GT = window.GT = window.GT || {};
GT.VERSAO = "v1.1.0";

/* Permissões por perfil (Configurações → Usuários → Permissões), gravadas em config/permissoes.
   O administrador tem todas. [chave, rótulo, explicação, conferida também pelas regras do banco] */
const PERMISSOES = [
  {grupo: "Atendimento", itens: [
    ["gerar", "Gerar links de termos", "Usar o botão Gerar link no Atendimento.", true],
    ["copiar", "Copiar a mensagem de novo", "Copiar outra vez o link e o token de um termo pendente.", false],
    ["rastreio", "Ver o rastreio do termo", "Botão do olho: quando o paciente abriu, errou o token ou o CPF e assinou.", false],
    ["baixar", "Baixar o termo assinado", "Baixar o PDF assinado, conferido com o que o paciente assinou.", true],
    ["cancelar", "Cancelar links pendentes", "Cancelar um link que ainda não foi assinado.", true]]},
  {grupo: "Relatórios", itens: [
    ["dashboard", "Ver o Dashboard", "Gráficos e números do período.", false],
    ["dados", "Ver Configurações → Dados", "Status de todos os termos do período.", false],
    ["planilha", "Baixar a planilha (.csv)", "Exportar os termos de Dados para o Excel.", false]]}
];
const PERM_PADRAO = {SUPERVISORA: {}, ATENDENTE: {dashboard: false}};   // o que não aparece aqui começa ligado
let cfgPerm = {};
function permPerfil(p, chave){
  if (p === "ADMIN") return true;
  const v = (cfgPerm[p] || {})[chave];
  if (typeof v === "boolean") return v;
  return !!PERM_PADRAO[p] && PERM_PADRAO[p][chave] !== false;
}
const pode = chave => !!perfil && permPerfil(perfil.perfil, chave);
/* Termos por usuário: usuarios/{uid}/termos guarda as famílias liberadas (a família é o código da
   1ª versão do termo, então a permissão vale também para as versões novas). Sem a lista: todos. */
const familiaDe = m => m.familia || m.id;
const termoLiberado = m => !perfil || !perfil.termos || perfil.termos[familiaDe(m)] === true;

/* alvo: o uid da pessoa que a ação alterou (cadastro, perfil, senha, status), para o histórico dela */
function auditar(evento, t = {}, detalhe = "", alvo = ""){
  if (!usuarioFb || !perfil) return Promise.resolve();
  const r = {
    em: TS(), evento, uid: usuarioFb.uid, nome: String(perfil.nome || usuarioFb.email).slice(0, 120),
    token: t.token || "", pedido: t.pedido || "", unidade: t.unidade || "", detalhe: String(detalhe || "").slice(0, 400)
  };
  if (alvo) r.alvo = String(alvo).slice(0, 128);
  return db.ref("auditoria").push(r).catch(e => registrarErro("auditoria", e));
}
/* A saída fica no histórico da pessoa: grava antes de desconectar (depois o banco não aceita) e espera no máximo 1,5 s */
const registrarSaida = como => Promise.race([auditar("SAIU", {}, como), new Promise(fim => setTimeout(fim, 1500))]);

/* =====================================================
   CONFIGURAÇÕES GRAVADAS NO BANCO
   config/geral · config/unidades · modelos (dados) · modelosPdf (arquivo)
   ===================================================== */
let cfgGeral = {}, modelosBanco = {}, cfgLiberada = false, pararConfig = () => {};
const pedidoObrigatorio = () => cfgGeral.pedidoObrigatorio !== false;
const unidadesAtivas = () => UNIDADES.filter(u => u[2] !== false);
const todosModelos = () => {
  const l = Object.entries(MODELOS).map(([id, m]) => Object.assign({id, padrao: true, familia: id, versao: 1, ativo: cfgGeral.termoPadraoAtivo !== false && !cfgGeral.termoPadraoRemovido, removido: cfgGeral.termoPadraoRemovido || null}, m));
  Object.entries(modelosBanco).forEach(([id, m]) => l.push(Object.assign({id}, m)));
  return l;
};
const nomeModelo = id => { const m = MODELOS[id] || modelosBanco[id]; return m ? (m.curto || m.nome) : (id || "—"); };

/* Acompanha as configurações ao vivo; a promessa termina quando a primeira leitura chega */
function ouvirConfig(){
  pararConfig();
  const refs = [], ok = [false, false, false, false];
  const ler = (i, caminho, aplicar) => new Promise(fim => {
    const ref = db.ref(caminho);
    const cb = ref.on("value", s => { ok[i] = true; cfgLiberada = ok.every(Boolean); aplicar(s.val() || {}); aoMudarConfig(); fim(); },
      e => { registrarErro(caminho, e); ok[i] = false; cfgLiberada = false; fim(); });
    refs.push(() => ref.off("value", cb));
  });
  cfgLiberada = false; cfgGeral = {}; modelosBanco = {}; cfgPerm = {}; UNIDADES = UNIDADES_PADRAO.slice();
  pararConfig = () => { refs.forEach(f => f()); pararConfig = () => {}; };
  return Promise.all([
    ler(0, "config/geral", v => { cfgGeral = v; }),
    ler(1, "config/unidades", v => {
      const l = Object.keys(v).sort().map(c => [c, v[c].nome, v[c].ativa !== false]);
      UNIDADES = l.length ? l : UNIDADES_PADRAO.slice();
    }),
    ler(2, "modelos", v => { modelosBanco = v; }),
    ler(3, "config/permissoes", v => { cfgPerm = v; })
  ]);
}
function aoMudarConfig(){
  if (!perfil) return;
  if ($("#modelo")) preencherAtendimento();
  if ($("#hLista")) desenharHistorico();
  if ($("#cfgUnidades")) desenharUnidades();
  if ($("#cfgTermos")) desenharTermos();
  if ($("#cfgPerm")) desenharPermissoes();
  if (authPronto && abaAtual){   // permissões mudaram: o menu e o Dashboard acompanham
    desenharSidebar(abaAtual);
    if (abaAtual === "dashboard" && !pode("dashboard")) location.hash = "atendimento";
  }
}

/* O próprio perfil, ao vivo: bloqueado, apagado ou com senha nova sai na hora; perfil,
   unidade e termos liberados mudam sem precisar entrar de novo. */
let pararPerfil = () => {};
function ouvirPerfil(u){
  pararPerfil();
  const ref = db.ref("usuarios/" + u.uid);
  const cb = ref.on("value", s => {
    const p = s.val(); if (!perfil || usuarioFb !== u) return;
    if (!p || p.ativo !== true || p.substituido || p.apagado){
      msgLogin = "Seu acesso ao painel foi alterado pelo administrador. Entre de novo ou fale com ele.";
      document.querySelectorAll(".modal").forEach(m => m.remove());
      mostrarCarga("Saindo do sistema…", false);
      perfil = null; auth.signOut(); return;
    }
    const antes = JSON.stringify([perfil.perfil, perfil.unidade]), termos = JSON.stringify(perfil.termos || null), nome = perfil.nome;
    perfil = p;
    if (p.nome !== nome && $("#sbEu")) desenharSidebar(abaAtual);   // nome novo (no próprio perfil) aparece na barra lateral
    if (JSON.stringify([p.perfil, p.unidade]) !== antes){ ouvirCadastros(); rota(); }
    else if (JSON.stringify(p.termos || null) !== termos) aoMudarConfig();
  }, () => {});
  pararPerfil = () => { ref.off("value", cb); pararPerfil = () => {}; };
}

/* Pedidos de cadastro aguardando: o administrador geral vê a contagem no menu e em Gerenciar */
let pedidosCadastro = [], pararCadastros = () => {};
function ouvirCadastros(){
  pararCadastros(); pedidosCadastro = []; pintarPedidos();
  if (!ehAdminGeral()) return;
  const ref = db.ref("cadastros");
  const cb = ref.on("value", s => {
    const l = []; s.forEach(c => { const v = c.val(); if (v && v.situacao === "PENDENTE") l.push(Object.assign({uid: c.key}, v)); });
    pedidosCadastro = l.sort((a, b) => (a.em || 0) - (b.em || 0)); pintarPedidos();
  }, () => { pedidosCadastro = []; pintarPedidos(); });
  pararCadastros = () => { ref.off("value", cb); pararCadastros = () => {}; };
}
function pintarPedidos(){
  const n = pedidosCadastro.length, txt = n === 1 ? "1 pedido de cadastro" : n + " pedidos de cadastro";
  const marca = (el, cls, rot) => {
    if (!el) return;
    let b = el.querySelector("." + cls);
    if (!n){ if (b) b.remove(); if (rot) el.setAttribute("aria-label", rot); return; }
    if (!b){ b = document.createElement("span"); b.className = cls; el.append(b); }
    b.textContent = n; el.setAttribute("aria-label", `${rot}, ${txt}`);
  };
  marca($('.sb-item[data-aba="configuracoes"]'), "sb-badge", "Configurações");
  marca($('.cfg-subs a[href="#configuracoes/usuario/gerenciar"]'), "cfg-n", "Gerenciar");
  desenharPedidos();
}

/* ================== Rotas ================== */
let desligar = [];   // listeners a desligar ao trocar de tela
function pararListeners(){ desligar.forEach(f => { try { f(); } catch(e){} }); desligar = []; }
function rota(){
  pararListeners(); escTela = null;
  const h = location.hash;
  if (h.startsWith("#assinar=")) return location.replace(linkDo(h.slice(9)));   // links antigos
  cabecalho();
  if (!firebaseOk) return telaConfig();
  if (acaoEmail){ if (!acaoEmail.aberta) telaAcaoEmail(); return; }   // link do e-mail (senha nova ou confirmação): vem antes do login
  if (!authPronto){ telaEntrada(CARREGANDO_AU); return; }
  if (!usuarioFb || !perfil) return telaLogin();
  const aba = h.slice(1).split("/")[0];
  telaPainel(aba === "dashboard" && pode("dashboard") ? "dashboard" : aba === "configuracoes" || aba === "usuarios" ? "configuracoes" : aba === "perfil" ? "perfil" : "atendimento");
}
/* Trocar de tela no painel abre a tela de carregamento leve até a nova tela ficar pronta */
function textoAbrindo(){
  const [a, s, ss] = location.hash.slice(1).split("/");
  if (a === "dashboard") return "Abrindo o Dashboard…";
  if (a === "perfil") return "Abrindo o seu perfil…";
  if (a !== "configuracoes" && a !== "usuarios") return "Abrindo o Atendimento…";
  if (s === "usuario" && ss === "perfil") return "Abrindo o perfil…";
  const aba = s && abasConfig().find(x => x.id === s), sub = aba && ss && aba.subs.find(x => x[0] === ss);
  return "Abrindo " + (sub ? sub[1] : aba ? aba.nome : "as Configurações") + "…";
}
addEventListener("hashchange", () => { marcarNav(); if (authPronto && usuarioFb && perfil) mostrarCarga(textoAbrindo()); rota(); });

/* Esc: fecha sempre o que foi aberto por último, um de cada vez; sem nada aberto, volta para a página anterior.
   Ordem: 1) o menu da conta; 2) o pop-up mais recente (com 3 abertos, fecha o de cima, depois o do meio e
   por último o de baixo); 3) a barra lateral aberta no celular; 4) o que a tela tem aberto (no perfil, os
   dados abertos para editar); 5) com o cursor num campo da página, sai do campo (o que foi digitado fica);
   6) a página anterior do sistema (nunca sai do sistema). Com a tela de carregamento aberta, o Esc espera.
   Pop-up ou edição do perfil com algo mudado: o Esc pergunta antes (ver "Alterações não salvas", perto das janelas). */
let navN = 0;          // a posição desta página no histórico do navegador (0 = a primeira aberta no sistema nesta aba)
let escTela = null;    // a tela pode tratar o Esc antes de voltar de página (devolve true se tratou); rota() zera
function marcarNav(){
  try {
    const s = history.state;
    if (s && Number.isInteger(s.navN)) navN = s.navN;   // voltou ou avançou para uma página já vista
    else { navN++; history.replaceState(Object.assign({}, s, {navN}), ""); }   // página nova
  } catch(e){}
}
try { const s = history.state; if (s && Number.isInteger(s.navN)) navN = s.navN; else history.replaceState(Object.assign({}, s, {navN: 0}), ""); } catch(e){}
const CAMPO_ESC = "input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=file]),textarea,select,[contenteditable=true]";
document.addEventListener("keydown", e => {
  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  esconderDica();
  const c = document.getElementById("carga"); if (c && !c.classList.contains("sai")) return;
  const menu = $("#sbMenu");
  if (menu && !menu.hidden){ e.preventDefault(); abrirMenuConta(false); $("#sbMais").focus(); return; }
  const pop = [...document.querySelectorAll(".modal")].pop();
  // _pedir pergunta antes se há campos mudados (ver "Alterações não salvas"); a troca de senha obrigatória não fecha
  if (pop){ e.preventDefault(); if (pop._pedir) pop._pedir(); else if (pop._fechar) pop._fechar(); return; }
  if ($("#sidebar").classList.contains("sb-open")){ e.preventDefault(); abrirGaveta(false); return; }
  if (escTela && escTela()){ e.preventDefault(); return; }
  const a = document.activeElement;
  if (a && a !== document.body && a.matches(CAMPO_ESC)){ e.preventDefault(); a.blur(); return; }
  if (navN > 0 && authPronto && usuarioFb && perfil && !acaoEmail){ e.preventDefault(); history.back(); }
});

function cabecalho(){
  const painel = firebaseOk && authPronto && !!usuarioFb && !!perfil;
  mostrarSidebar(painel);
}

/* =====================================================
   TELAS DE ENTRADA (antes do login): mesmo desenho da tela de login do Gestão TI.
   À esquerda, a marca e o conteúdo; à direita, em branco, a logo e as marcas do grupo.
   ===================================================== */
const IC_AU = {
  user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>',
  login: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/></svg>',
  mail: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
  senha: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  olho: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>'
};
/* Campo com ícone; senha ganha o olho de mostrar/esconder */
function campoAu(id, rotulo, ic, attrs){
  const olho = /type="password"/.test(attrs) ? `<button type="button" class="au-olho" aria-label="Mostrar senha" aria-pressed="false">${IC_AU.olho}</button>` : "";
  return `<label class="au-lbl" for="${id}">${rotulo}</label><div class="au-campo">${IC_AU[ic]}<input id="${id}" ${attrs}>${olho}</div>`;
}
function telaEntrada(conteudo){
  $("#app").innerHTML = `<main class="au"><div class="au-card">
    <div class="au-esq">
      <div class="au-marca"><b>Sistema de Termos</b></div>
      <hr class="au-linha">
      <div class="au-corpo">${conteudo}</div>
      <p class="au-pe">Sistema TI · ${GT.VERSAO}</p>
    </div>
    <div class="au-dir">
      <img src="img/logo-lamic.png" alt="LAMIC Laboratório" class="au-logo">
      <img src="img/marcas-grupo.png" alt="Grupo LAMIC: Laboratório, Vacinas, Kids e Viva+" class="au-marcas">
    </div>
  </div></main>`;
  document.querySelectorAll(".au-olho").forEach(b => { b.onclick = () => {
    const i = b.parentNode.querySelector("input"), ver = i.type === "password";
    i.type = ver ? "text" : "password"; b.classList.toggle("on", ver);
    b.setAttribute("aria-pressed", String(ver)); b.setAttribute("aria-label", ver ? "Esconder senha" : "Mostrar senha");
  }; });
  avisoCookies();
}
const CARREGANDO_AU = '<p class="au-carregando" role="status">Carregando…</p>';
function telaConfig(){
  fimCarga();
  telaEntrada(`<h1 class="au-tit">Não foi possível <span>carregar</span></h1>
    <p class="au-sub">Verifique a conexão com a internet e se os scripts do Firebase estão no <b>index.html</b>. Depois recarregue a página.</p>`);
}

/* =====================================================
   PRIVACIDADE (LGPD): Termos de uso, Política de privacidade e Cookies
   Os três textos abrem em pop-up a partir do login, do cadastro e do aviso de cookies.
   Ao mudar qualquer texto, troque LGPD_VERSAO: o aviso de cookies volta a aparecer para todos e
   os aceites seguintes (cadastro e entrada) ficam registrados com a versão nova.
   ===================================================== */
const LGPD_VERSAO = "1.2 de 29/12/2026";
const LGPD_CHAVE = "lamic_aviso_cookies";   // guarda só a versão do aviso já vista
const LAMIC_ID = "LABORATORIO LAMIC LTDA, CNPJ nº 06.736.219/0001-30, com sede na R. Pe. Cícero, nº 759, Centro, CEP 63010-020, Juazeiro do Norte-CE";
const LGPD_EMAIL = "dpo@laboratoriolamic.com.br";   // e-mail do Encarregado (DPO)
const LGPD_CONTATO = `<ul><li>Encarregado pelo Tratamento de Dados Pessoais (DPO), nos termos do art. 41 da LGPD</li>
  <li>E-mail: <b>${LGPD_EMAIL}</b></li><li>Telefone: +55 88 9 9987-9996</li>
  <li>Endereço: R. Pe. Cícero, nº 759, Centro, CEP 63010-020, Juazeiro do Norte-CE</li></ul>`;
const linkDoc = (doc, texto) => `<button type="button" class="lgpd-lk" data-doc="${doc}">${texto}</button>`;
const DOCS_LGPD = {
  termos: {titulo: "Termos de uso", sub: "Regras para quem usa o Sistema de Termos", secoes: () => [
    ["O que é o sistema", `<p>O Sistema de Termos é uma ferramenta interna do ${LAMIC_ID} (“LAMIC”), usada para gerar, enviar e acompanhar a assinatura eletrônica de termos pelos pacientes. O acesso é restrito a colaboradores autorizados pela LAMIC e serve apenas às atividades de trabalho.</p>`],
    ["Acesso pessoal", `<ul><li>O acesso é feito com o seu e-mail e a sua senha, que são pessoais e intransferíveis. Não os compartilhe, nem com colegas.</li>
      <li>Use uma senha que você não use em outros serviços e troque-a se suspeitar que outra pessoa a conhece.</li>
      <li>Cadastre um e-mail que só você usa: é nele que chegam o link de confirmação do cadastro e o link para criar uma senha nova. Se não pediu um desses links, ignore o e-mail e avise a equipe de TI.</li>
      <li>Saia do sistema ao terminar, principalmente em computador compartilhado. A sessão também termina ao fechar o navegador e depois de ${CONFIG.INATIVIDADE_MIN} minutos sem uso.</li>
      <li>Depois de ${LOGIN_DESAFIO} senhas erradas, o sistema pede uma verificação; depois de ${LOGIN_MAX}, o usuário fica bloqueado por ${LOGIN_BLOQUEIO_MIN} minutos.</li>
      <li>Tudo o que for feito com o seu usuário fica registrado em seu nome.</li></ul>`],
    ["Sigilo dos dados dos pacientes", `<ul><li>Acesse somente os dados necessários ao atendimento que está fazendo.</li>
      <li>Envie o link de assinatura apenas ao próprio paciente ou ao seu responsável legal, pelos canais oficiais da LAMIC.</li>
      <li>Não copie, fotografe, imprima, encaminhe nem guarde dados de pacientes fora dos sistemas da LAMIC sem necessidade de trabalho.</li>
      <li>O dever de sigilo continua depois do fim do seu vínculo com a LAMIC.</li></ul>
      <p>Esses cuidados decorrem do sigilo profissional, da Lei Geral de Proteção de Dados Pessoais (Lei nº 13.709/2018, LGPD) e das normas internas da LAMIC.</p>`],
    ["Registro das ações", `<p>Para a segurança e para comprovar os atos praticados, o sistema registra as ações feitas com cada usuário, como a entrada no sistema, a geração e o cancelamento de links, o download de termos assinados e as alterações de configuração, com data, hora, usuário e unidade. A administração da LAMIC pode consultar esses registros. Os detalhes estão na ${linkDoc("privacidade", "Política de privacidade")}.</p>`],
    ["Uso indevido", `<p>O uso em desacordo com estes termos pode levar à suspensão do acesso, sem prejuízo das medidas previstas no contrato de trabalho ou de prestação de serviços, nas normas internas e na lei.</p>`],
    ["Incidentes", `<p>Comunique imediatamente à administração ou à equipe de TI da LAMIC qualquer suspeita de acesso indevido, de senha descoberta por outra pessoa ou de link enviado à pessoa errada. Quanto antes o aviso, menor o risco para o paciente.</p>`],
    ["Atualizações", `<p>Versão ${LGPD_VERSAO}. Estes termos podem ser atualizados. A versão em vigor fica sempre disponível na tela de entrada, e mudanças relevantes são avisadas no sistema.</p>`]
  ]},
  privacidade: {titulo: "Política de privacidade", sub: "Como a LAMIC trata os dados de quem usa o Sistema de Termos", secoes: () => [
    ["Quem é o controlador", `<p>O ${LAMIC_ID} (“LAMIC”) é o controlador dos dados pessoais tratados no Sistema de Termos. Esta política trata dos dados dos colaboradores que usam o painel. Os dados dos pacientes que assinam termos seguem o Aviso de Privacidade apresentado ao próprio paciente no momento da assinatura.</p>`],
    ["Quais dados são tratados", `<ul><li><b>Cadastro:</b> nome, e-mail, unidade e perfil de acesso. O e-mail serve para entrar no sistema e para receber o link de confirmação do cadastro e o link para criar uma senha nova.</li>
      <li><b>Perfil (opcional):</b> telefone e o texto “Sobre”, só se você mesmo preencher no seu perfil. Só você e o administrador geral do sistema veem esses dados, e você pode alterá-los ou apagá-los quando quiser.</li>
      <li><b>Senha:</b> guardada pelo Firebase Authentication (Google) apenas de forma criptografada. Nem a LAMIC nem o sistema têm acesso a ela.</li>
      <li><b>Registros de uso:</b> data, hora, usuário e unidade das ações feitas no sistema, como entrar, gerar ou cancelar links, baixar termos assinados e alterar configurações.</li>
      <li><b>Segurança:</b> o número de senhas erradas e o horário de um eventual bloqueio temporário.</li>
      <li><b>Pedido de cadastro:</b> os dados informados no pedido, a versão dos Termos de uso e desta política aceita no pedido, a data e a hora, e a decisão do administrador (autorizado ou recusado), com quem decidiu e quando.</li>
      <li><b>Dados técnicos de conexão:</b> endereço IP e tipo de navegador, recebidos pelos provedores do item 5 para entregar as páginas e proteger os serviços. O sistema não grava o endereço IP dos colaboradores.</li></ul>`],
    ["Para que os dados são usados", `<ul><li>Identificar quem acessa e liberar só o que cada perfil e cada unidade podem ver;</li>
      <li>Analisar e autorizar os pedidos de cadastro;</li>
      <li>Permitir que o administrador fale com você pelo telefone que você informar no perfil, se informar;</li>
      <li>Registrar e comprovar as ações feitas no sistema, inclusive em auditorias e na defesa de direitos;</li>
      <li>Proteger o sistema contra acessos indevidos, fraudes e tentativas de adivinhar senhas;</li>
      <li>Cumprir obrigações legais e regulatórias e atender requisições de autoridades.</li></ul>`],
    ["Bases legais", `<ul><li>Execução do contrato de trabalho ou de prestação de serviços (art. 7º, V, da LGPD), para o cadastro e o controle de acesso;</li>
      <li>Cumprimento de obrigação legal ou regulatória (art. 7º, II);</li>
      <li>Exercício regular de direitos (art. 7º, VI), para guardar os registros de uso como prova;</li>
      <li>Legítimo interesse (art. 7º, IX), para a segurança do sistema e a prevenção de fraudes, respeitadas as suas legítimas expectativas.</li></ul>
      <p>O aceite pedido no cadastro e na entrada registra que você foi informado destas regras. Ele não é a base legal do tratamento desses dados.</p>`],
    ["Com quem os dados são compartilhados", `<ul><li><b>Google</b>: Firebase Authentication e Realtime Database, que fazem o login, enviam os e-mails de confirmação e de senha nova e guardam o banco de dados${CONFIG.RECAPTCHA_CHAVE ? ", reCAPTCHA, que verifica que o acesso não vem de robôs," : ""} e Google Fonts, que entrega as fontes de texto das páginas;</li>
      <li><b>GitHub</b>, que hospeda as páginas do sistema;</li>
      <li>Autoridades públicas, quando houver obrigação legal ou ordem judicial.</li></ul>
      <p>Os provedores atuam como operadores, sob as instruções da LAMIC. Seus servidores podem ficar fora do Brasil; essa transferência internacional segue o art. 33 da LGPD e as garantias contratuais desses provedores. A LAMIC não vende dados pessoais e não os usa para publicidade.</p>`],
    ["Por quanto tempo os dados são guardados", `<ul><li><b>Cadastro:</b> enquanto o acesso estiver ativo. Depois que o acesso é encerrado, o registro fica inativo, para identificar o autor das ações já registradas.</li>
      <li><b>Telefone e “Sobre”:</b> até você apagar, ou até o acesso ser encerrado, quando são apagados.</li>
      <li><b>Registros de uso e pedidos de cadastro:</b> pelo tempo necessário à segurança e à comprovação dos atos praticados, observados os prazos legais de guarda dos documentos a que se referem.</li>
      <li><b>Senhas erradas:</b> até a próxima entrada correta ou o fim do bloqueio.</li></ul>
      <p>Encerrados os prazos, os dados são eliminados ou anonimizados, salvo as hipóteses de conservação do art. 16 da LGPD.</p>`],
    ["Segurança", `<p>A LAMIC adota medidas técnicas e administrativas para proteger os dados, entre elas: conexão criptografada (HTTPS), senha forte obrigatória, verificação contra robôs e bloqueio temporário após senhas erradas, sessão que termina sozinha, acesso por perfil e por unidade, regras de acesso no banco de dados e registro das ações. Em caso de incidente de segurança que possa causar risco ou dano relevante, a LAMIC comunicará os titulares afetados e a Autoridade Nacional de Proteção de Dados (ANPD), nos termos do art. 48 da LGPD.</p>`],
    ["Cookies", `<p>O sistema usa apenas cookies e armazenamento do navegador necessários para o login, a segurança e o funcionamento. Não há cookies de publicidade nem de análise de navegação. A lista completa está em ${linkDoc("cookies", "Cookies e armazenamento")}.</p>`],
    ["Seus direitos", `<p>Nos termos do art. 18 da LGPD, você pode pedir, gratuitamente, a confirmação de que seus dados são tratados, o acesso a eles, a correção de dados incompletos, inexatos ou desatualizados, a anonimização, o bloqueio ou a eliminação de dados desnecessários ou tratados em desconformidade com a lei, a portabilidade e a informação sobre com quem eles são compartilhados. Você também pode se opor a tratamento irregular e apresentar reclamação à ANPD. Alguns dados podem ser mantidos quando a lei exigir ou para comprovar os atos praticados no sistema.</p>`],
    ["Encarregado e canais de contato", `<p>Para exercer seus direitos ou tirar dúvidas sobre esta política:</p>${LGPD_CONTATO}<p>As solicitações recebem número de protocolo e são respondidas nos prazos do art. 19 da LGPD.</p>`],
    ["Atualizações", `<p>Versão ${LGPD_VERSAO}. Esta política pode ser atualizada para refletir mudanças na lei ou no sistema. A versão em vigor fica sempre disponível na tela de entrada, e mudanças relevantes são avisadas no sistema.</p>`]
  ]},
  cookies: {titulo: "Cookies e armazenamento", sub: "O que o Sistema de Termos guarda no seu navegador", secoes: () => [
    ["Resumo", `<p>O Sistema de Termos <b>não usa</b> cookies de publicidade, de análise de navegação ou de rastreamento. Usa apenas cookies e armazenamento do navegador necessários para você entrar, para a segurança e para o funcionamento das telas. Por serem indispensáveis, eles se baseiam no legítimo interesse (art. 7º, IX, da LGPD) e não dependem de consentimento; o aviso de cookies existe para informar você.</p>`],
    ["O que fica guardado", `<div class="tbw"><table class="tb lgpd-tb"><thead><tr><th>Item</th><th>Para que serve</th><th>Quanto tempo fica</th></tr></thead><tbody>
      <tr><td>Sessão de login<small>Firebase Authentication (Google)</small></td><td>Manter você conectado enquanto usa o sistema.</td><td>Até sair ou fechar o navegador.</td></tr>
      <tr><td>Conexão com o banco de dados<small>Firebase Realtime Database (Google)</small></td><td>Guardar dados técnicos da conexão com o servidor.</td><td>Até limpar os dados do navegador.</td></tr>
      ${CONFIG.RECAPTCHA_CHAVE ? '<tr><td>Verificação de segurança<small>Google reCAPTCHA</small></td><td>Confirmar que o acesso vem do sistema verdadeiro, e não de robôs.</td><td>Conforme a política do Google.</td></tr>' : ""}
      <tr><td>Senhas erradas<small>lamic_falhas_…</small></td><td>Contar senhas erradas, para pedir a verificação e bloquear tentativas em excesso.</td><td>Até fechar o navegador.</td></tr>
      <tr><td>Controle da entrada<small>lamic_login_novo, lamic_trocar_senha</small></td><td>Registrar a entrada no sistema e pedir a troca de uma senha fraca.</td><td>Até fechar o navegador.</td></tr>
      <tr><td>Menu lateral<small>lamic_sb_recolhida</small></td><td>Lembrar se você deixou o menu recolhido.</td><td>Até limpar os dados do navegador.</td></tr>
      <tr><td>Aviso de cookies<small>lamic_aviso_cookies</small></td><td>Lembrar que você já viu este aviso.</td><td>Até limpar os dados do navegador ou o aviso mudar.</td></tr>
    </tbody></table></div>`],
    ["Nada de dados de pacientes", `<p>Nenhum desses itens guarda dados de pacientes. Eles ficam apenas no banco de dados do sistema, protegido por login e por regras de acesso.</p>`],
    ["Serviços de terceiros", `<p>As fontes de texto das páginas vêm do Google Fonts. Para isso, o navegador informa ao Google o endereço IP e o tipo de navegador, sem gravar cookies. As páginas são hospedadas pelo GitHub, que recebe os mesmos dados técnicos para entregá-las.</p>`],
    ["Como controlar", `<p>Você pode apagar ou bloquear cookies e dados de sites nas configurações do navegador. Se bloquear o armazenamento do navegador, não será possível entrar no sistema, porque a sessão de login depende dele.</p>`],
    ["Dúvidas e atualizações", `<p>Versão ${LGPD_VERSAO}. Dúvidas: <b>${LGPD_EMAIL}</b>. Veja também a ${linkDoc("privacidade", "Política de privacidade")} e os ${linkDoc("termos", "Termos de uso")}.</p>`]
  ]}
};
function abrirDocLgpd(qual){
  const d = DOCS_LGPD[qual]; if (!d) return;
  const j = abrirJanela({id: "janLgpd", titulo: d.titulo, sub: d.sub, classe: "jan-cad jan-lgpd"});
  if (!perfil) j.d.classList.add("modal-entrada");
  j.corpo.innerHTML = `<div class="lgpd-doc">${d.secoes().map(([t, c], i) => secaoJanela("", `${i + 1}. ${t}`, c)).join("")}</div>
    <div class="jan-acoes"><button type="button" data-volta>Fechar</button></div>`;
  $("[data-volta]", j.corpo).onclick = j.fechar;
}
/* Os links para os textos ficam no login, no cadastro, no aviso de cookies e dentro dos próprios textos */
document.addEventListener("click", e => {
  const b = e.target.closest && e.target.closest("[data-doc]");
  if (!b) return;
  e.preventDefault();   // dentro da caixa do cadastro, abrir o texto não marca a caixa
  abrirDocLgpd(b.dataset.doc);
});
/* Aviso de cookies: aparece nas telas de entrada até a pessoa clicar em "Entendi" (de novo se a versão mudar) */
function avisoCookies(){
  let visto = false; try { visto = localStorage.getItem(LGPD_CHAVE) === LGPD_VERSAO; } catch(e){}
  if (visto || $("#avisoCookies")) return;
  const a = document.createElement("section");
  a.id = "avisoCookies"; a.className = "lgpd-aviso"; a.setAttribute("aria-label", "Aviso de cookies");
  a.innerHTML = `<p><b>Cookies e privacidade.</b> Este sistema usa apenas cookies e armazenamento do navegador necessários para o login, a segurança e o funcionamento. Não usamos cookies de publicidade nem de análise de navegação.</p>
    <div class="lgpd-aviso-bt"><button type="button" class="sec" data-doc="cookies">Saiba mais</button><button type="button" id="cookiesOk">Entendi</button></div>`;
  document.body.appendChild(a);
  $("#cookiesOk").onclick = () => { try { localStorage.setItem(LGPD_CHAVE, LGPD_VERSAO); } catch(e){} a.remove(); };
}

/* =====================================================
   LOGIN POR E-MAIL E SENHA (Firebase Authentication)
   Cada pessoa entra com o próprio e-mail. O Firebase manda para esse e-mail o link de
   confirmação do cadastro e o link para criar uma senha nova ("Esqueci a senha" e o botão
   do administrador em Usuários). Os dois links abrem esta mesma página (telaAcaoEmail).
   O nó público logins/{e-mail, com "," no lugar de "."} guarda o uid e as senhas erradas.
   ===================================================== */
const normEmail = s => String(s || "").trim().toLowerCase();
const emailValido = e => e.length <= 120 && /^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(e);
const chaveLogin = email => "logins/" + normEmail(email).replace(/\./g, ",");   // o banco não aceita "." no nome do nó
const MSG_EMAIL = "E-mail inválido. Confira se está escrito certo (ex.: maria.souza@gmail.com).";
let emConfiguracao = false;

function erroAuth(e){
  const c = e && e.code || "";
  if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c)) return "E-mail ou senha incorretos.";
  if (/too-many-requests/.test(c)) return "Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.";
  if (/weak-password|password-does-not-meet/.test(c)) return REGRA_SENHA;
  if (/email-already-in-use/.test(c)) return "Já existe um cadastro com este e-mail.";
  if (/invalid-email|missing-email/.test(c)) return MSG_EMAIL;
  if (/expired-action-code/.test(c)) return "Este link venceu. Peça um link novo.";
  if (/invalid-action-code/.test(c)) return "Este link já foi usado ou não é válido. Peça um link novo.";
  if (/user-disabled/.test(c)) return "Esta conta está desativada. Fale com o administrador do sistema.";
  if (/unauthorized-continue-uri|unauthorized-domain/.test(c)) return "Este endereço do sistema não está autorizado no Firebase. Avise a equipe de TI.";
  if (/requires-recent-login/.test(c)) return "Por segurança, saia e entre de novo antes de trocar a senha.";
  if (/network/.test(c)) return "Sem conexão com a internet.";
  return "Não foi possível concluir (" + (c || (e && e.message)) + ").";
}

/* Senha da equipe: 8 caracteres ou mais, com número e caractere especial */
const REGRA_SENHA = "A senha precisa ter pelo menos 8 caracteres, com pelo menos 1 número e 1 caractere especial (ex.: ! @ # $ %).";
const senhaForte = s => String(s).length >= 8 && /\d/.test(s) && /[^A-Za-z0-9]/.test(s);

/* Tentativas de login: 3 erros pedem a verificação; 5 erros bloqueiam o e-mail por 30 minutos
   (ou até a pessoa criar uma senha nova pelo link do e-mail). A contagem fica no banco (vale em
   qualquer computador). Para um e-mail sem cadastro, conta só neste navegador, para a tela se
   comportar igual e não revelar quem tem cadastro. */
const LOGIN_DESAFIO = 3, LOGIN_MAX = 5, LOGIN_BLOQUEIO_MIN = 30;
const chaveFalha = u => "lamic_falhas_" + u;
function falhasLocais(u){ try { return JSON.parse(sessionStorage.getItem(chaveFalha(u))) || {n: 0}; } catch(e){ return {n: 0}; } }
function lerFalhas(u, l){ const f = l && l.uid ? (l.falhas || {n: 0}) : falhasLocais(u); return {n: f.n || 0, ate: f.ate || 0}; }   // com cadastro, vale a do banco
async function gravarFalhas(u, l, f){
  try { if (f.n) sessionStorage.setItem(chaveFalha(u), JSON.stringify(f)); else sessionStorage.removeItem(chaveFalha(u)); } catch(e){}
  if (l && l.uid) await db.ref(chaveLogin(u) + "/falhas").set(f).catch(e => registrarErro("tentativas de login", e));
}
const minutosAte = ms => Math.max(1, Math.ceil((ms - agoraServidor()) / 60000));

/* Verificação "não sou um robô": código desenhado com ruído, que a pessoa digita */
function novoDesafio(){
  const cv = $("#desCv"); if (!cv) return;
  let s = ""; const letras = LETRAS_SENHA + NUMEROS_SENHA;
  while (s.length < 5){ const n = crypto.getRandomValues(new Uint8Array(1))[0]; if (n < 248) s += letras[n % 31]; }
  cv.dataset.c = s; $("#desIn").value = "";
  const x = cv.getContext("2d"), w = cv.width, h = cv.height, r = n => Math.random() * n;
  x.clearRect(0, 0, w, h); x.fillStyle = "#E8F0FD"; x.fillRect(0, 0, w, h);
  for (let i = 0; i < 6; i++){ x.strokeStyle = `rgba(11,42,91,${.15 + r(.25)})`; x.lineWidth = 1 + r(2); x.beginPath(); x.moveTo(r(w), r(h)); x.bezierCurveTo(r(w), r(h), r(w), r(h), r(w), r(h)); x.stroke(); }
  [...s].forEach((c, i) => { x.save(); x.translate(18 + i * 30, 34 + r(10) - 5); x.rotate(r(.7) - .35); x.font = `700 ${26 + r(6)}px Sora, sans-serif`; x.fillStyle = "#0B2A5B"; x.fillText(c, 0, 0); x.restore(); });
  for (let i = 0; i < 40; i++){ x.fillStyle = `rgba(11,42,91,${r(.5)})`; x.fillRect(r(w), r(h), 2, 2); }
}
const desafioOk = () => $("#desafio").hidden || $("#desIn").value.trim().toUpperCase() === $("#desCv").dataset.c;

async function telaLogin(){
  telaEntrada(CARREGANDO_AU);
  let configurado = true;
  try { configurado = (await db.ref("config/configurado").once("value")).val() === true; } catch(e){}
  fimCarga();
  if (!configurado) return telaPrimeiroAcesso();
  telaEntrada(`<h1 class="au-oculto">Entrar no Sistema de Termos</h1>
  <form class="au-form" id="fLogin" novalidate>
    ${campoAu("lg", "E-mail", "mail", 'type="email" autocomplete="username" autocapitalize="none" spellcheck="false" inputmode="email" placeholder="Seu e-mail"')}
    ${campoAu("pw", "Senha", "senha", 'type="password" autocomplete="current-password" placeholder="Sua senha"')}
    <p class="au-esqueci"><button type="button" class="au-link" id="irEsqueci">Esqueci a senha</button></p>
    <div class="desafio" id="desafio" hidden>
      <p>Confirme que você não é um robô: digite o código abaixo.</p>
      <div class="des-linha"><canvas id="desCv" width="170" height="52" role="img" aria-label="Código de verificação em imagem"></canvas><button type="button" class="ic" id="desNovo" title="Trocar o código" aria-label="Trocar o código">${ICON.ref}</button></div>
      <input id="desIn" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Código de verificação">
    </div>
    <p class="au-msg ${okLogin ? "ok" : "erro"}" id="err" role="alert">${esc(msgLogin)}</p>
    <button id="entrar" class="au-btn">Entrar</button>
  </form>
  <p class="au-troca">Não tem cadastro? <button type="button" class="au-link" id="irCadastro">Cadastre-se</button></p>
  <p class="au-lgpd" id="lgpdLogin">Ao entrar, você concorda com os <button type="button" class="au-link" data-doc="termos">Termos de uso</button> e declara estar ciente da <button type="button" class="au-link" data-doc="privacidade">Política de privacidade</button> e do <button type="button" class="au-link" data-doc="cookies">uso de cookies</button>.</p>
  ${comRecaptcha() ? `<p class="au-lgpd rc-login">${AVISO_RECAPTCHA}</p>` : ""}`);
  // o aviso (senha nova, e-mail confirmado, sessão encerrada) fica até a pessoa agir: a tela pode ser redesenhada antes disso
  const limparAviso = () => { msgLogin = ""; okLogin = false; };
  if (emailLogin) $("#lg").value = emailLogin;
  $("#irCadastro").onclick = () => { limparAviso(); telaCadastro(); };
  $("#irEsqueci").onclick = () => { limparAviso(); telaEsqueci(normEmail($("#lg").value)); };
  const mostrarDesafio = sim => { const novo = sim && $("#desafio").hidden; $("#desafio").hidden = !sim; if (novo) novoDesafio(); };
  $("#desNovo").onclick = novoDesafio;
  $("#lg").onchange = async () => {   // ao escolher o e-mail, já mostra a verificação se ele estiver com 3 erros
    const em = normEmail($("#lg").value); if (!emailValido(em)) return;
    try { const l = (await db.ref(chaveLogin(em)).once("value")).val(); mostrarDesafio(lerFalhas(em, l).n >= LOGIN_DESAFIO); } catch(e){}
  };
  if (emailLogin) $("#lg").onchange();   // e-mail já preenchido (voltou do link): a verificação já aparece, se for o caso
  $("#fLogin").onsubmit = async ev => {
    ev.preventDefault();
    const b = $("#entrar"), err = $("#err"), email = normEmail($("#lg").value), senha = $("#pw").value;
    if (b.disabled) return;
    limparAviso(); err.className = "au-msg erro"; err.textContent = "";
    if (!email || !senha){ err.textContent = "Informe o e-mail e a senha."; return; }
    if (!emailValido(email)){ err.textContent = MSG_EMAIL; return; }
    emailLogin = email;
    b.disabled = true; b.textContent = "Entrando…";
    let l = null, f = {n: 0}, liberado = false;
    try { liberado = sessionStorage.getItem(CHAVE_SENHA_NOVA) === email; if (liberado) sessionStorage.removeItem(CHAVE_SENHA_NOVA); } catch(e){}
    try {
      l = (await db.ref(chaveLogin(email)).once("value")).val();
      f = lerFalhas(email, l);
      // acabou de criar a senha nova: 1 tentativa mesmo com o bloqueio (com a senha certa, o login zera a contagem)
      if (f.ate && f.ate > agoraServidor() && !liberado) throw {bloqueio: f.ate};
      liberado = liberado && f.ate > agoraServidor();
      if (f.ate && !liberado){ f = {n: 0}; await gravarFalhas(email, l, f); }   // o bloqueio de 30 minutos já passou
      if (f.n >= LOGIN_DESAFIO && !desafioOk()){ mostrarDesafio(true); throw {robo: true}; }
      // sem o registro do login (por exemplo, logo depois de trocar o e-mail pelo link), o Firebase confere a senha;
      // as senhas erradas contam só neste navegador e, ao entrar, aoMudarLogin cria o registro do e-mail novo
      try { sessionStorage.setItem("lamic_login_novo", "1"); if (senhaForte(senha)) sessionStorage.removeItem("lamic_trocar_senha"); else sessionStorage.setItem("lamic_trocar_senha", "1"); } catch(e){}
      mostrarCarga("Entrando no sistema…", false);   // fecha quando o painel abrir (telaPainel)
      await auth.signInWithEmailAndPassword(email, senha);
      try { sessionStorage.removeItem(chaveFalha(email)); } catch(e){}
    } catch(e){
      fimCarga();
      if (e && e.bloqueio) err.textContent = `Este e-mail está bloqueado por excesso de tentativas. Tente de novo em ${minutosAte(e.bloqueio)} minuto${minutosAte(e.bloqueio) > 1 ? "s" : ""} ou crie uma senha nova em “Esqueci a senha”.`;
      else if (e && e.robo) err.textContent = $("#desIn").value ? "Código de verificação incorreto. Tente o novo código." : "Digite o código de verificação.";
      else if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(e && e.code || "")){
        const n = f.n + 1, novo = n >= LOGIN_MAX ? {n: LOGIN_MAX, ate: Math.round(agoraServidor()) + LOGIN_BLOQUEIO_MIN * 60000} : {n};
        if (!liberado) await gravarFalhas(email, l, novo);   // ainda bloqueado no banco: o bloqueio continua como estava
        err.textContent = n >= LOGIN_MAX ? `E-mail ou senha incorretos. Por segurança, este e-mail ficou bloqueado por ${LOGIN_BLOQUEIO_MIN} minutos. Para liberar agora, crie uma senha nova em “Esqueci a senha”.`
          : `E-mail ou senha incorretos. ${LOGIN_MAX - n === 1 ? "Resta 1 tentativa" : `Restam ${LOGIN_MAX - n} tentativas`} antes do bloqueio de ${LOGIN_BLOQUEIO_MIN} minutos.`;
        $("#pw").value = "";
      } else err.textContent = erroAuth(e);
      if (e && e.robo) novoDesafio(); else if (!$("#desafio").hidden || f.n + 1 >= LOGIN_DESAFIO) { mostrarDesafio(true); novoDesafio(); }
      b.disabled = false; b.textContent = "Entrar";
    }
  };
  (emailLogin ? $("#pw") : $("#lg")).focus();
}

/* Esqueci a senha: o Firebase manda para o e-mail o link para criar a senha nova (ver "LINKS DO E-MAIL").
   A resposta é a mesma para e-mail com ou sem cadastro, para não revelar quem tem cadastro. */
function telaEsqueci(email = ""){
  fimCarga();
  telaEntrada(`<h1 class="au-tit">Esqueceu a <span>senha?</span></h1>
  <p class="au-sub">Digite o e-mail do seu cadastro. Vamos enviar um link para você criar uma senha nova.</p>
  <form class="au-form" id="fEsqueci" novalidate>
    ${campoAu("esEmail", "E-mail", "mail", 'type="email" autocomplete="username" autocapitalize="none" spellcheck="false" inputmode="email" placeholder="Seu e-mail"')}
    <p class="au-msg erro" id="esMsg" role="alert"></p>
    <button id="esEnviar" class="au-btn">Enviar link</button>
  </form>
  <p class="au-troca"><button type="button" class="au-link" id="esVoltar">Voltar para o login</button></p>`);
  $("#esEmail").value = email;
  $("#esVoltar").onclick = () => { const em = normEmail($("#esEmail").value); if (em) emailLogin = em; telaLogin(); };
  $("#fEsqueci").onsubmit = async ev => {
    ev.preventDefault();
    const b = $("#esEnviar"), m = $("#esMsg"), em = normEmail($("#esEmail").value);
    if (b.disabled) return;
    m.className = "au-msg erro";
    if (!emailValido(em)){ m.textContent = MSG_EMAIL; return; }
    m.textContent = ""; b.disabled = true; b.textContent = "Enviando…"; mostrarCarga("Enviando o link…");
    try {
      try { await enviarLinkSenha(em); }
      catch(e){ if (!/user-not-found/.test(e && e.code || "")) throw e; }   // sem cadastro: mesma resposta
      emailLogin = em;
      m.className = "au-msg ok";
      m.textContent = "Pronto! Se este e-mail tiver cadastro, enviamos um link para criar uma senha nova. O link vale por 1 hora. Veja também a caixa de spam.";
      b.textContent = "Link enviado";
      setTimeout(() => { if (b.isConnected){ b.disabled = false; b.textContent = "Enviar de novo"; } }, 30000);   // evita vários e-mails seguidos
    } catch(e){ m.textContent = erroAuth(e); b.disabled = false; b.textContent = "Enviar link"; }
    finally { fimCarga(); }
  };
  $("#esEmail").focus();
}
/* Link para criar uma senha nova, enviado pelo Firebase ao e-mail (vale 1 hora; a senha atual continua valendo até a pessoa criar a nova) */
const enviarLinkSenha = email => { auth.languageCode = "pt-BR"; return auth.sendPasswordResetEmail(email, linkDeVolta("senha=nova", email)); };
/* Link "Confirme seu e-mail" (cadastro, primeiro acesso e login com o e-mail ainda sem confirmar) */
const enviarConfirmacao = u => { auth.languageCode = "pt-BR"; return u.sendEmailVerification(linkDeVolta("email=confirmado", u.email)); };
/* Endereço do botão "Continuar" da página do Firebase: volta para o login deste sistema, com o e-mail */
const linkDeVolta = (q, email) => ({url: location.origin + location.pathname.replace(/[^/]*$/, "") + "?" + q + "&e=" + encodeURIComponent(normEmail(email))});
const MSG_CONFIRMADO = "E-mail confirmado! Entre com o seu e-mail e a senha. Se o cadastro ainda aguarda o administrador, você consegue entrar assim que ele autorizar.";
const CHAVE_SENHA_NOVA = "lamic_senha_nova";   // e-mail que acabou de criar a senha nova: libera 1 tentativa mesmo com o bloqueio

/* =====================================================
   LINKS DO E-MAIL: "Crie sua senha nova" e "Confirme seu e-mail"
   Hoje o link do e-mail abre a página do Firebase: a pessoa cria a senha (ou confirma o e-mail) lá
   e o botão "Continuar" volta para cá com ?senha=nova&e=… ou ?email=confirmado&e=… (linkDeVolta).
   Se a URL de ação do Firebase apontar para esta página, o link chega aqui com ?mode=resetPassword
   ou ?mode=verifyEmail e o código (oobCode), e as telas são as deste sistema. O e-mail de acesso
   não muda pelo sistema, então não há link de troca de e-mail.
   O endereço é limpo na hora, para o código não ficar no histórico. Ao terminar, volta para o login.
   ===================================================== */
let acaoEmail = (() => {
  try {
    const q = new URLSearchParams(location.search), modo = q.get("mode"), codigo = q.get("oobCode");
    const volta = q.get("senha") === "nova" ? "voltouSenha" : q.get("email") === "confirmado" ? "voltouEmail" : "";
    if (!(modo && codigo) && !volta) return null;
    history.replaceState(history.state, "", location.pathname + location.hash);   // guarda a posição no histórico (o Esc usa)
    if (volta){ const e = normEmail(q.get("e")); return {modo: volta, email: emailValido(e) ? e : "", aberta: false}; }
    return {modo, codigo, aberta: false};
  } catch(e){ return null; }
})();
/* A senha nova é criada numa aba nova (a do link do e-mail): a aba que ficou no login ou no
   "Esqueci a senha" volta sozinha para o login, já com o aviso e sem o bloqueio de tentativas. */
let canalSenha = null;
try { canalSenha = new BroadcastChannel("lamic_senha_nova"); } catch(e){}
if (canalSenha) canalSenha.onmessage = ev => {
  const em = normEmail(ev.data && ev.data.email);
  try { sessionStorage.removeItem(chaveFalha(em)); if (em) sessionStorage.setItem(CHAVE_SENHA_NOVA, em); } catch(e){}
  if ((usuarioFb && perfil) || acaoEmail || !$("#fEsqueci, #fLogin")) return;
  emailLogin = em; msgLogin = "Senha nova criada. Entre com ela."; okLogin = true; telaLogin();
};
async function telaAcaoEmail(){
  const a = acaoEmail; a.aberta = true;
  if (a.modo === "voltouSenha"){   // voltou da página do Firebase depois de criar a senha nova
    try { if (a.email){ sessionStorage.removeItem(chaveFalha(a.email)); sessionStorage.setItem(CHAVE_SENHA_NOVA, a.email); } } catch(e){}
    try { if (canalSenha && a.email) canalSenha.postMessage({email: a.email}); } catch(e){}
    return voltarAoLogin(a.email, "Senha nova criada. Entre com ela.", true);
  }
  if (a.modo === "voltouEmail") return voltarAoLogin(a.email, MSG_CONFIRMADO, true);
  telaEntrada(CARREGANDO_AU);
  if (a.modo === "resetPassword"){
    let email = "";
    try { email = normEmail(await auth.verifyPasswordResetCode(a.codigo)); }
    catch(e){ return linkInvalido(e, true); }
    return telaSenhaNova(a.codigo, email);
  }
  if (a.modo === "verifyEmail"){
    try {
      const info = await auth.checkActionCode(a.codigo);
      await auth.applyActionCode(a.codigo);
      return voltarAoLogin(normEmail(info && info.data && info.data.email), MSG_CONFIRMADO, true);
    } catch(e){ return linkInvalido(e, false); }
  }
  linkInvalido(null, false);
}
function telaSenhaNova(codigo, email){
  fimCarga();
  telaEntrada(`<h1 class="au-tit">Crie sua <span>senha nova</span></h1>
  <p class="au-sub">Para a conta <b id="snEmail"></b>. Depois de salvar, você volta para o login.</p>
  <form class="au-form" id="fSenhaNova" novalidate>
    <input type="email" class="au-oculto" id="snUser" autocomplete="username" tabindex="-1" aria-hidden="true">
    ${campoAu("snSen", "Senha nova", "senha", 'type="password" autocomplete="new-password" placeholder="Crie a senha"')}
    ${campoAu("snSen2", "Confirmar a senha", "senha", 'type="password" autocomplete="new-password" placeholder="Repita a senha"')}
    <p class="au-dica">8 caracteres ou mais, com pelo menos 1 número e 1 símbolo (ex.: ! @ # $ %).</p>
    <p class="au-msg erro" id="snErr" role="alert"></p>
    <button id="snOk" class="au-btn">Salvar senha nova</button>
  </form>
  <p class="au-troca"><button type="button" class="au-link" id="snVoltar">Voltar para o login</button></p>`);
  $("#snEmail").textContent = email; $("#snUser").value = email;
  $("#snVoltar").onclick = () => voltarAoLogin(email);
  $("#fSenhaNova").onsubmit = async ev => {
    ev.preventDefault();
    const b = $("#snOk"), err = m => { $("#snErr").textContent = m; }, s = $("#snSen").value;
    if (b.disabled) return;
    if (!senhaForte(s)) return err(REGRA_SENHA);
    if (s !== $("#snSen2").value) return err("As duas senhas não são iguais.");
    err(""); b.disabled = true; b.textContent = "Salvando…"; mostrarCarga("Salvando a senha nova…", false);   // fecha quando o login aparecer
    try { await auth.confirmPasswordReset(codigo, s); }
    catch(e){
      fimCarga();
      if (/expired-action-code|invalid-action-code/.test(e && e.code || "")) return linkInvalido(e, true);
      err(erroAuth(e)); b.disabled = false; b.textContent = "Salvar senha nova"; return;
    }
    await destravarLogin(email, s);
    try { if (canalSenha) canalSenha.postMessage({email}); } catch(e){}
    voltarAoLogin(email, "Senha nova criada. Entre com ela.", true);
  };
  $("#snSen").focus();
}
/* Depois da senha nova: entra e sai na hora, sem abrir o painel, só para zerar as senhas erradas
   (o bloqueio de 30 minutos acaba junto). Se não der, a contagem zera no próximo login certo. */
async function destravarLogin(email, senha){
  try { sessionStorage.removeItem(chaveFalha(email)); } catch(e){}
  emConfiguracao = true;
  try {
    await auth.signInWithEmailAndPassword(email, senha);
    await db.ref(chaveLogin(email) + "/falhas").set({n: 0}).catch(() => {});
  } catch(e){}
  try { await auth.signOut(); } catch(e){}
  emConfiguracao = false;
}
function linkInvalido(e, senha){
  fimCarga();
  const c = e && e.code || "";
  const motivo = /network/.test(c) ? "Sem conexão com a internet. Confira a conexão e abra o link do e-mail de novo."
    : /expired-action-code/.test(c) ? "Este link venceu."
    : /user-disabled|user-not-found/.test(c) ? "A conta deste link não está mais ativa. Fale com o administrador do sistema."
    : "Este link já foi usado ou não é válido.";
  telaEntrada(`<h1 class="au-tit">Link <span>inválido</span></h1>
  <p class="au-sub" id="liMotivo"></p>
  <div class="au-form"><button type="button" class="au-btn" id="liPrincipal">${senha ? "Pedir um link novo" : "Ir para o login"}</button></div>
  ${senha ? '<p class="au-troca"><button type="button" class="au-link" id="liLogin">Voltar para o login</button></p>' : ""}`);
  $("#liMotivo").textContent = motivo + " " + (senha ? "Peça um link novo em “Esqueci a senha”: ele vale por 1 hora e só pode ser usado uma vez."
    : "Se você já confirmou o seu e-mail, é só entrar. Se não, entre com o e-mail e a senha: o sistema manda um link novo.");
  $("#liPrincipal").onclick = senha ? () => { acaoEmail = null; telaEsqueci(); } : () => voltarAoLogin("");
  if (senha) $("#liLogin").onclick = () => voltarAoLogin("");
}
function voltarAoLogin(email, texto = "", ok = false){
  acaoEmail = null;
  if (email) emailLogin = email;
  msgLogin = texto; okLogin = ok;
  rota();
}

/* Cadastro pela tela de login: abre num pop-up branco por cima do login, no mesmo desenho das
   outras janelas do sistema. A pessoa informa o e-mail e cria a senha (que nunca passa pelo banco).
   O Firebase manda para o e-mail o link de confirmação: o painel só abre com o e-mail confirmado.
   O pedido fica em cadastros/{uid} até o administrador geral autorizar ou recusar em
   Configurações → Usuários → Gerenciar. O e-mail já fica registrado em logins/. */
async function telaCadastro(){
  msgLogin = "";
  const j = abrirJanela({id: "janCadastro", titulo: "Criar cadastro", sub: "Preencha seus dados. O administrador do sistema confere e libera o seu acesso.", classe: "jan-cad", fixa: true});
  j.d.classList.add("modal-entrada");
  j.corpo.innerHTML = `<form class="jan-form" id="fCad" novalidate>
    ${secaoJanela(ICON.user, "Seus dados", `
      <label>Nome completo <input id="cNome" maxlength="80" autocomplete="name" placeholder="Seu nome completo"></label>
      <label>E-mail <input id="cEmail" type="email" maxlength="120" autocomplete="username" autocapitalize="none" spellcheck="false" inputmode="email" placeholder="Ex.: maria.souza@gmail.com"></label>
      <small class="hint campo-dica">É com ele que você vai entrar. Use um e-mail só seu: vamos mandar para ele um link para confirmar o cadastro.</small>
      <label>Unidade onde trabalha <select id="cUn"><option value="">Carregando…</option></select></label>`)}
    ${secaoJanela(ICON.cadeado, "Senha de acesso", `
      <div class="grid2"><label>Senha <input id="cSen" type="password" autocomplete="new-password" placeholder="Crie a senha"></label>
        <label>Confirmar senha <input id="cSen2" type="password" autocomplete="new-password" placeholder="Repita a senha"></label></div>
      <small class="hint campo-dica">8 caracteres ou mais, com pelo menos 1 número e 1 símbolo (ex.: ! @ # $ %).</small>`)}
    <label class="chk lgpd-chk"><input type="checkbox" id="cAceite"><span>Li e concordo com os ${linkDoc("termos", "Termos de uso")} e declaro estar ciente da ${linkDoc("privacidade", "Política de privacidade")} e do ${linkDoc("cookies", "uso de cookies")}.</span></label>
    <div class="err" id="cErr" role="alert"></div>
    <div class="jan-acoes"><button type="button" class="sec" data-volta>Cancelar</button><button id="cEnviar" data-salvar>Enviar cadastro</button></div>
  </form>`;
  $("[data-volta]", j.corpo).onclick = j.fechar;
  $("#fCad").onsubmit = async ev => {
    ev.preventDefault();
    const b = $("#cEnviar"), err = m => { $("#cErr").textContent = m; };
    if (b.disabled) return;
    const nome = $("#cNome").value.trim().replace(/\s+/g, " ").slice(0, 80), email = normEmail($("#cEmail").value), unidade = $("#cUn").value, senha = $("#cSen").value;
    if (nome.length < 3) return err("Informe seu nome completo.");
    if (!emailValido(email)) return err(MSG_EMAIL);
    if (!unidade) return err("Escolha a unidade onde você trabalha.");
    if (!senhaForte(senha)) return err(REGRA_SENHA);
    if (senha !== $("#cSen2").value) return err("As duas senhas não são iguais.");
    if (!$("#cAceite").checked) return err("Para enviar, marque que leu e concorda com os Termos de uso e a Política de privacidade.");
    err(""); b.disabled = true; b.textContent = "Enviando…"; mostrarCarga("Enviando o cadastro…");
    emConfiguracao = true;   // a conta nova entra sozinha no Firebase: a tela não deve abrir o painel
    let cred = null;
    try {
      if ((await db.ref(chaveLogin(email)).once("value")).exists()) throw {code: "auth/email-already-in-use"};
      cred = await auth.createUserWithEmailAndPassword(email, senha);
      try { await cred.user.updateProfile({displayName: nome}); } catch(_){}   // o nome aparece no e-mail de confirmação
      await db.ref().update({
        ["cadastros/" + cred.user.uid]: {nome, email, unidade, em: TS(), situacao: "PENDENTE",
          aceite: {versao: LGPD_VERSAO, em: TS()}},   // prova de que a pessoa leu os Termos de uso e a Política de privacidade
        [chaveLogin(email)]: {email, uid: cred.user.uid}
      });
      let enviado = true;
      try { await enviarConfirmacao(cred.user); } catch(_){ enviado = false; }   // se falhar, vai de novo no primeiro login
      cred = null;
      await auth.signOut();
      emConfiguracao = false;
      emailLogin = email;
      cadastroEnviado(j, nome, email, enviado);
    } catch(e){
      if (cred && cred.user){ try { await cred.user.delete(); } catch(_){ try { await auth.signOut(); } catch(__){} } }   // conta criada sem o pedido: desfaz
      emConfiguracao = false;
      err(/email-already-in-use/.test(e && e.code || "") ? "Este e-mail já tem cadastro. Use Entrar ou, se esqueceu a senha, “Esqueci a senha”."
        : /PERMISSION_DENIED|permission/i.test(String(e && (e.code || e.message))) ? "Não foi possível enviar o cadastro. Tente de novo ou fale com o administrador." : erroAuth(e));
      b.disabled = false; b.textContent = "Enviar cadastro";
    } finally { fimCarga(); }
  };
  $("#cNome").focus();
  let uns = UNIDADES_PADRAO.map(x => [x[0], x[1], true]);   // os nomes das unidades são públicos
  try { const v = (await db.ref("config/unidades").once("value")).val(); if (v) uns = Object.keys(v).sort().map(k => [k, v[k].nome, v[k].ativa !== false]); } catch(e){}
  if (!j.d.isConnected || !$("#cUn")) return;   // fechou o pop-up enquanto carregava
  $("#cUn").innerHTML = `<option value="">Escolha a unidade</option>` + uns.filter(x => x[2]).map(x => `<option value="${esc(x[0])}">${esc(x[0])} – ${esc(x[1])}</option>`).join("");
}
/* Pedido gravado: o mesmo pop-up mostra a confirmação; fechar volta ao login que está atrás */
function cadastroEnviado(j, nome, email, enviado){
  if (!j.d.isConnected) return toast("Cadastro enviado. Confirme o seu e-mail e aguarde a autorização do administrador.");
  $("h2", j.d).textContent = "Cadastro enviado"; j.subtitulo("Seu pedido foi para o administrador do sistema.");
  j.corpo.innerHTML = `<section id="cadOk" class="cad-ok">
    <span class="cad-ok-ic" aria-hidden="true">${ICON.ok}</span>
    <p class="jan-txt">Obrigado, <b id="cadNome"></b>. ${enviado ? "Enviamos um link de confirmação para" : "Vamos mandar um link de confirmação para"} <b id="cadEmail"></b>${enviado ? ": abra o seu e-mail e clique no link (veja também a caixa de spam)." : " no seu primeiro login."}</p>
    <p class="jan-txt">Quando o administrador autorizar, entre com o seu e-mail e a senha que você criou.</p>
    <div class="jan-acoes"><button type="button" id="cadVoltar">Voltar para o login</button></div>
  </section>`;
  $("#cadNome").textContent = nome.split(" ")[0]; $("#cadEmail").textContent = email;
  $("#cadVoltar").onclick = () => { j.fechar(); if ($("#lg") && !$("#lg").value) $("#lg").value = email; }; $("#cadVoltar").focus();
}
/* Quem entrou mas ainda não tem usuário liberado: diz em que pé está o pedido */
async function situacaoDoCadastro(uid){
  let c = null; try { c = (await db.ref("cadastros/" + uid).once("value")).val(); } catch(e){}
  if (c && c.situacao === "PENDENTE") return "Seu cadastro ainda aguarda a autorização do administrador. Assim que ele liberar, você consegue entrar.";
  if (c && c.situacao === "RECUSADO") return "Seu cadastro não foi autorizado. Fale com o administrador do sistema.";
  return "Seu usuário não tem acesso liberado ao painel. Fale com o administrador.";
}

/* Primeiro acesso: só aparece enquanto o sistema não tem nenhum usuário. Cria o administrador geral. */
function telaPrimeiroAcesso(){
  telaEntrada(`<h1 class="au-tit">Configuração <span>inicial</span></h1>
  <p class="au-sub">O sistema ainda não tem usuários. Crie agora o <b>administrador</b>: ele vê todas as unidades, o Dashboard e cadastra os colaboradores. Esta tela não aparece mais depois disso.</p>
  <div class="au-form">
    ${campoAu("pnome", "Seu nome", "user", 'autocomplete="name" placeholder="Ex.: Felipe Santana (TI)"')}
    ${campoAu("pemail", "E-mail", "mail", 'type="email" autocomplete="username" autocapitalize="none" spellcheck="false" inputmode="email" placeholder="Seu e-mail"')}
    <p class="au-dica">É com ele que você vai entrar. Vamos mandar para ele um link para confirmar que o e-mail é seu.</p>
    <div class="au-2col"><div>${campoAu("psen", "Senha", "senha", 'type="password" autocomplete="new-password" placeholder="Crie a senha"')}</div>
      <div>${campoAu("psen2", "Confirmar", "senha", 'type="password" autocomplete="new-password" placeholder="Repita a senha"')}</div></div>
    <p class="au-dica">8 caracteres ou mais, com pelo menos 1 número e 1 símbolo (ex.: ! @ # $ %).</p>
    <p class="au-msg erro" id="err" role="alert"></p>
    <button type="button" id="pcriar" class="au-btn">Criar administrador</button>
  </div>`);
  $("#pcriar").onclick = async () => {
    const err = m => { $("#err").textContent = m; }, b = $("#pcriar");
    const nome = $("#pnome").value.trim().slice(0, 80), email = normEmail($("#pemail").value), senha = $("#psen").value;
    if (!nome) return err("Informe seu nome.");
    if (!emailValido(email)) return err(MSG_EMAIL);
    if (!senhaForte(senha)) return err(REGRA_SENHA);
    if (senha !== $("#psen2").value) return err("As duas senhas não são iguais.");
    err(""); b.disabled = true; b.textContent = "Criando…"; mostrarCarga("Criando o administrador…", false);   // fecha quando o login aparecer
    emConfiguracao = true;
    let cred = null;
    try {
      cred = await auth.createUserWithEmailAndPassword(email, senha);
      try { await cred.user.updateProfile({displayName: nome}); } catch(_){}
      const uid = cred.user.uid;
      await db.ref().update({
        ["usuarios/" + uid]: {nome, email, unidade: "TODAS", perfil: "ADMIN", ativo: true, criadoEm: TS()},
        [chaveLogin(email)]: {email, uid},
        ["config/configurado"]: true
      });
      let enviado = true;
      try { await enviarConfirmacao(cred.user); } catch(_){ enviado = false; }
      cred = null;
      await auth.signOut();
      emConfiguracao = false;
      voltarAoLogin(email, enviado ? `Administrador criado. Enviamos um link de confirmação para ${email}: abra o e-mail, clique no link e depois entre aqui.`
        : "Administrador criado. Entre com o e-mail e a senha: o sistema manda o link de confirmação do e-mail.", true);
    } catch(e){
      emConfiguracao = false; fimCarga();
      if (cred && cred.user) { try { await cred.user.delete(); } catch(_){} }
      err(/PERMISSION_DENIED|permission/i.test(String(e && (e.code || e.message))) ? "O sistema já foi configurado. Recarregue a página e entre com seu e-mail." : erroAuth(e));
      b.disabled = false; b.textContent = "Criar administrador";
    }
  };
  $("#pnome").focus();
}

/* Entrou com o e-mail ainda sem confirmar: manda o link de confirmação de novo e sai.
   Depois de clicar no link, é só entrar de novo. */
async function pedirConfirmacao(u){
  let enviado = true;
  try { await enviarConfirmacao(u); } catch(e){ enviado = false; }   // o Firebase recusa se pedir de novo em pouco tempo
  msgLogin = enviado ? `Falta confirmar o seu e-mail. Enviamos um link para ${u.email}: abra o e-mail, clique no link e entre de novo. Veja também a caixa de spam.`
    : `Falta confirmar o seu e-mail. Use o link que enviamos para ${u.email} (veja também a caixa de spam). Se ele não chegou, tente entrar de novo daqui a alguns minutos.`;
  okLogin = false; emailLogin = u.email || emailLogin;
  await auth.signOut();
}
/* O e-mail de acesso não muda pelo sistema. Se a equipe de TI trocar o e-mail da conta direto no Firebase
   (Authentication), na entrada seguinte o cadastro e o registro do login passam para o e-mail novo.
   As regras só deixam gravar o e-mail da conta que entrou (e apagar o registro do e-mail antigo dela). */
async function sincronizarEmail(u, p){
  const novo = normEmail(u.email), antigo = normEmail(p.email);
  try {
    const up = {["usuarios/" + u.uid + "/email"]: novo};
    const ln = (await db.ref(chaveLogin(novo)).once("value")).val();
    if (!ln || ln.uid === u.uid) up[chaveLogin(novo)] = {email: novo, uid: u.uid};
    const la = emailValido(antigo) ? (await db.ref(chaveLogin(antigo)).once("value")).val() : null;
    if (la && la.uid === u.uid) up[chaveLogin(antigo)] = null;
    await db.ref().update(up);
    p.email = novo;
    auditar("USUARIO_SALVO", {}, `e-mail de login trocado: ${antigo} → ${novo} (a conta do Firebase já estava com o e-mail novo)`, u.uid);
  } catch(e){ registrarErro("troca do e-mail", e); }
}
async function aoMudarLogin(u){
  if (emConfiguracao) return;
  usuarioFb = u; perfil = null; pararConfig(); pararPerfil(); pararCadastros(); abaAtual = "";
  if (!u && $("#trocaSenha")) $("#trocaSenha").remove();
  ultimoUso = Date.now();
  if (u){
    try {
      const p = (await db.ref("usuarios/" + u.uid).once("value")).val();
      if (!u.emailVerified){ await pedirConfirmacao(u); return; }   // o painel só abre com o e-mail confirmado
      if (p && p.ativo === true && !p.substituido && !p.apagado) perfil = p;
      else { msgLogin = p ? "Seu usuário não tem acesso liberado ao painel. Fale com o administrador." : await situacaoDoCadastro(u.uid); okLogin = false; await auth.signOut(); return; }
      if (normEmail(u.email) !== normEmail(p.email)) await sincronizarEmail(u, p);   // o e-mail da conta foi trocado no Firebase
      let novo = false; try { novo = sessionStorage.getItem("lamic_login_novo") === "1"; sessionStorage.removeItem("lamic_login_novo"); } catch(e){}
      if (novo){ auditar("LOGIN", {}, `Ciente dos Termos de uso, da Política de privacidade e do uso de cookies (versão ${LGPD_VERSAO})`); db.ref(chaveLogin(u.email) + "/falhas").set({n: 0}).catch(() => {}); }   // zera as tentativas erradas
      await ouvirConfig();
      if (usuarioFb !== u) return;   // saiu enquanto carregava
      ouvirPerfil(u); ouvirCadastros();
    } catch(e){ msgLogin = "Não foi possível carregar seu perfil: " + msgErro(e); await auth.signOut(); return; }
  }
  authPronto = true;
  if (!u && $("#fCad, #cadOk")) return;   // quem está se cadastrando continua com o pop-up do cadastro aberto
  rota();
  let trocar = false; try { trocar = sessionStorage.getItem("lamic_trocar_senha") === "1"; } catch(e){}
  if (u && perfil && trocar) abrirTrocaSenha(true);
}

/* Sai sozinho depois de um tempo sem uso (computador compartilhado no balcão) */
let ultimoUso = Date.now();
["pointerdown", "keydown", "wheel", "touchstart"].forEach(ev => addEventListener(ev, () => { if (!sessaoVencida()) ultimoUso = Date.now(); }, {capture: true, passive: true}));
let saindoPorTempo = false;
function sessaoVencida(){
  if (saindoPorTempo) return true;
  if (!usuarioFb || !perfil || Date.now() - ultimoUso < CONFIG.INATIVIDADE_MIN * 60000) return false;
  saindoPorTempo = true;
  msgLogin = `Sessão encerrada após ${CONFIG.INATIVIDADE_MIN} minutos sem uso. Entre de novo.`;
  document.querySelectorAll(".modal").forEach(m => m.remove());
  mostrarCarga("Saindo do sistema…", false);
  registrarSaida(`sessão encerrada após ${CONFIG.INATIVIDADE_MIN} minutos sem uso`).then(() => { saindoPorTempo = false; perfil = null; auth.signOut(); });
  return true;
}
setInterval(sessaoVencida, 15000);
document.addEventListener("visibilitychange", sessaoVencida);   // o relógio pode ter parado com a aba escondida

/* Cada usuário troca a própria senha (pede a senha atual) */
function abrirTrocaSenha(obrigatoria){
  if ($("#trocaSenha")) return;
  const d = document.createElement("div");
  d.id = "trocaSenha"; d.className = "modal";
  d.innerHTML = `<div class="card modal-c" role="dialog" aria-modal="true" aria-labelledby="tsT">
    <h2 id="tsT">${obrigatoria ? "Crie uma senha nova" : "Alterar minha senha"}</h2>
    ${obrigatoria ? `<p class="hint">Sua senha atual não segue a regra de segurança. ${REGRA_SENHA}</p>` : ""}
    <label>Senha atual <input id="tsAt" type="password" autocomplete="current-password"></label>
    ${obrigatoria ? "" : '<p class="hint"><button type="button" class="linkbtn2" id="tsLink">Não lembra a senha atual? Receber o link no e-mail</button></p>'}
    <label>Nova senha <input id="tsN1" type="password" autocomplete="new-password" placeholder="8+ caracteres, com número e símbolo"></label>
    <label>Repita a nova senha <input id="tsN2" type="password" autocomplete="new-password"></label>
    <div class="err" id="tsErr" role="alert"></div>
    <div class="row"><button id="tsOk" data-salvar>Salvar nova senha</button>${obrigatoria ? "" : '<button class="sec" id="tsX">Cancelar</button>'}</div></div>`;
  document.body.appendChild(d);
  const fechar = () => d.remove();
  if (!obrigatoria){
    d._fechar = fechar;   // o Esc fecha; a troca obrigatória (senha fraca) não fecha
    d._pedir = () => fecharPedindo(d, fechar);   // com algo digitado, o Esc e o clique fora perguntam antes
    $("#tsX").onclick = fechar; d.onclick = e => { if (e.target === d) d._pedir(); };
    $("#tsLink").onclick = async () => {   // o mesmo link do "Esqueci a senha", para o e-mail de quem está logado
      const b = $("#tsLink"), email = auth.currentUser && auth.currentUser.email; if (!email || b.disabled) return;
      b.disabled = true;
      try { await comCarga("Enviando o link…", () => enviarLinkSenha(email)); auditar("USUARIO_SALVO", {}, "link de senha nova enviado para o próprio e-mail: " + email); fechar(); toast("Enviamos para " + email + " o link para criar uma senha nova"); }
      catch(e){ $("#tsErr").textContent = "Não foi possível enviar o link: " + erroAuth(e); b.disabled = false; }
    };
  }
  $("#tsAt").focus();
  $("#tsOk").onclick = async () => {
    const err = m => { $("#tsErr").textContent = m; }, b = $("#tsOk"), n1 = $("#tsN1").value;
    if (!senhaForte(n1)) return err(REGRA_SENHA);
    if (n1 === $("#tsAt").value) return err("A nova senha precisa ser diferente da atual.");
    if (n1 !== $("#tsN2").value) return err("As duas senhas novas não são iguais.");
    b.disabled = true; mostrarCarga("Trocando a senha…");
    try {
      const u = auth.currentUser;
      await u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, $("#tsAt").value));
      await u.updatePassword(n1);
      try { sessionStorage.removeItem("lamic_trocar_senha"); } catch(_){}
      auditar("SENHA_ALTERADA", {}, obrigatoria ? "senha fraca trocada logo depois de entrar" : "pelo próprio usuário, com a senha atual");
      fechar(); toast("Senha alterada");
    } catch(e){ err(/invalid-credential|wrong-password|invalid-login/.test(e && e.code || "") ? "A senha atual está incorreta." : erroAuth(e)); b.disabled = false; }
    finally { fimCarga(); }
  };
}

/* =====================================================
   PAINEL
   ===================================================== */
let abaAtual = "";
function telaPainel(aba){
  if (aba !== "dashboard") fimCarga();   // o Dashboard fecha a tela de carregamento quando os números chegam (carregarDash)
  abaAtual = aba;
  desenharSidebar(aba);
  $("#app").innerHTML = `
  <main class="${{configuracoes: "cfg-pagina", dashboard: "cfg-pagina", perfil: "cfg-pagina", atendimento: "cfg-pagina atend"}[aba] || "wrap"}">
    <div id="conteudo"></div>
  </main>
  <div class="toast" id="toast" role="status"></div>`;
  if (aba === "dashboard") telaDashboard(); else if (aba === "configuracoes") telaConfiguracoes(); else if (aba === "perfil") telaPerfilUsuario(usuarioFb.uid, true); else telaAtendimento();
}

/* ---------- Barra lateral ---------- */
const SB_CHAVE = "lamic_sb_recolhida";
const sbCelular = matchMedia("(max-width:768px)");
const sbRecolhida = () => !sbCelular.matches && $("#sidebar").classList.contains("sb-collapsed");
let sbAssinatura = "";

function mostrarSidebar(sim){
  document.body.classList.toggle("com-sb", sim);
  if (sim) return;
  $("#principal").classList.remove("sb-anim");   // ao entrar de novo, o conteúdo já nasce no lugar
  sbAssinatura = "";
  abrirGaveta(false); abrirMenuConta(false); esconderDica();
}

function desenharSidebar(aba){
  const itens = [["atendimento", "Atendimento", ICON.file]];
  if (pode("dashboard")) itens.push(["dashboard", "Dashboard", ICON.chart]);
  itens.push(["configuracoes", "Configurações", ICON.config]);
  const funcao = NOME_PERFIL[perfil.perfil] || "Colaborador", nome = String(perfil.nome || perfil.email || "");
  const assinatura = JSON.stringify([itens.map(i => i[0]), nome, funcao]);
  if (assinatura !== sbAssinatura){   // só redesenha se mudar o usuário, para não perder o foco do teclado
    sbAssinatura = assinatura;
    $("#sbNav").innerHTML = `<div class="sb-rot">Painel</div>` + itens.map(([id, rot, ic]) =>
      `<button type="button" class="sb-item" data-aba="${id}" aria-label="${rot}">${ic}<span class="sb-txt">${rot}</span></button>`).join("");
    $("#sbEu").innerHTML = `<span class="sb-av" aria-hidden="true">${esc((Array.from(nome.trim())[0] || "?").toUpperCase())}</span><span class="sb-quem"><b>${esc(nome)}</b><small>${funcao}</small></span>`;
    $("#sbEu").setAttribute("aria-label", `Meu perfil: ${nome}, ${funcao}`);
    $("#sbEu").title = "Ver meu perfil";
    $("#sbMais").innerHTML = ICON.seta;
  }
  document.querySelectorAll(".sb-item").forEach(b => {
    if (b.dataset.aba === aba) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  if (aba === "perfil") $("#sbEu").setAttribute("aria-current", "page"); else $("#sbEu").removeAttribute("aria-current");
  pintarPedidos();
}

function atualizarHamburguer(){
  const aberta = !sbRecolhida(), b = $("#sbToggle");
  b.setAttribute("aria-expanded", String(aberta));
  b.setAttribute("aria-label", aberta ? "Recolher menu" : "Expandir menu");
}
function recolherSidebar(sim){
  $("#sidebar").classList.toggle("sb-collapsed", sim);
  $("#principal").classList.toggle("main-expanded", sim);
  atualizarHamburguer();
}
function abrirGaveta(sim){   // celular: a barra abre por cima do conteúdo
  const sb = $("#sidebar"), estava = sb.classList.contains("sb-open");
  if (sim === estava) return;
  sb.classList.toggle("sb-open", sim);
  $("#principal").inert = sim;
  $("#sbAbrir").setAttribute("aria-expanded", String(sim));
  if (sim) $("#sbToggle").focus(); else if (sbCelular.matches) $("#sbAbrir").focus();
}
function abrirMenuConta(sim){
  const m = $("#sbMenu"), c = $("#sbConta");
  $("#sbMais").setAttribute("aria-expanded", String(sim));
  m.hidden = !sim;
  if (!sim) return;
  esconderDica();
  const r = c.getBoundingClientRect();
  m.style.left = r.left + "px"; m.style.bottom = (innerHeight - r.top + 8) + "px"; m.style.width = Math.max(r.width, 190) + "px";
  $("#meuPerfil").focus();
}
function mostrarDica(item){
  if (!item || !sbRecolhida()) return esconderDica();
  const r = item.getBoundingClientRect(), d = $("#sbTip");
  d.textContent = item.getAttribute("aria-label");
  d.style.left = (r.right + 12) + "px"; d.style.top = (r.top + r.height / 2) + "px";
  d.hidden = false;
}
function esconderDica(){ $("#sbTip").hidden = true; }

function iniciarSidebar(){
  const sb = $("#sidebar"), nav = $("#sbNav"), menu = $("#sbMenu"), conta = $("#sbConta");
  let salvo = false; try { salvo = localStorage.getItem(SB_CHAVE) === "1"; } catch(e){}
  recolherSidebar(salvo);

  $("#sbToggle").onclick = () => {
    abrirMenuConta(false); esconderDica();
    if (sbCelular.matches) return abrirGaveta(false);
    const sim = !sb.classList.contains("sb-collapsed");
    $("#principal").classList.add("sb-anim");
    recolherSidebar(sim);
    try { localStorage.setItem(SB_CHAVE, sim ? "1" : "0"); } catch(e){}
    setTimeout(redesenharDash, 260);   // o gráfico do Dashboard se ajusta à nova largura
  };
  $("#sbAbrir").onclick = () => abrirGaveta(true);
  $("#sbFundo").onclick = () => { abrirMenuConta(false); abrirGaveta(false); };

  nav.onclick = e => {
    const b = e.target.closest(".sb-item"); if (!b) return;
    esconderDica(); abrirGaveta(false);
    location.hash = b.dataset.aba;
  };
  nav.onmouseover = e => mostrarDica(e.target.closest(".sb-item"));
  nav.onmouseleave = esconderDica;
  nav.addEventListener("focusin", e => { if (e.target.matches(":focus-visible")) mostrarDica(e.target.closest(".sb-item")); });
  nav.addEventListener("focusout", esconderDica);
  sb.addEventListener("scroll", () => { esconderDica(); abrirMenuConta(false); });

  // A bolinha da conta e "Meu perfil" abrem o perfil de quem está logado (#perfil)
  const irPerfil = () => { abrirMenuConta(false); abrirGaveta(false); esconderDica(); location.hash = "perfil"; };
  $("#sbEu").onclick = irPerfil;
  $("#meuPerfil").innerHTML = `${ICON.user} Meu perfil`;
  $("#meuPerfil").onclick = irPerfil;
  $("#sair").innerHTML = `${ICON.sair} Sair do sistema`;
  $("#sair").onclick = async () => {
    abrirMenuConta(false); mostrarCarga("Saindo do sistema…", false);   // fecha quando a tela de login aparecer
    history.replaceState(history.state, "", location.pathname + location.search);   // limpa o endereço sem redesenhar o painel (guarda a posição no histórico, que o Esc usa)
    await registrarSaida("pelo botão Sair do sistema");
    auth.signOut();
  };
  $("#sbMais").onclick = () => abrirMenuConta(menu.hidden);
  document.addEventListener("pointerdown", e => { if (!menu.hidden && !menu.contains(e.target) && !conta.contains(e.target)) abrirMenuConta(false); });
  menu.addEventListener("focusout", e => { if (e.relatedTarget && !menu.contains(e.relatedTarget) && !conta.contains(e.relatedTarget)) abrirMenuConta(false); });
  // o Esc do menu da conta e da barra aberta no celular fica no Esc geral (perto das rotas)
  addEventListener("resize", () => { esconderDica(); abrirMenuConta(false); });
  sbCelular.addEventListener("change", () => { abrirGaveta(false); atualizarHamburguer(); });
}

let toastT;
function toast(t, erro){
  const el = $("#toast"); if (!el) return;
  el.textContent = t; el.classList.toggle("erro", !!erro); el.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), 3800);
}
const linkDo = token => new URL("assinar.html", CONFIG.LINK_BASE || location.href).href + "#t=" + token;

/* Token de acesso que o paciente digita: 5 letras e números, sem os que se confundem (0/O, 1/I/L) */
const LETRAS_SENHA = "ABCDEFGHJKMNPQRSTUVWXYZ", NUMEROS_SENHA = "23456789";
function gerarSenha(){
  const todos = LETRAS_SENHA + NUMEROS_SENHA;
  for (;;){
    let s = "";
    while (s.length < 5){ const n = crypto.getRandomValues(new Uint8Array(1))[0]; if (n < 248) s += todos[n % 31]; }   // 248 = 8 x 31: todos com a mesma chance
    if (/[A-Z]/.test(s) && /[0-9]/.test(s)) return s;
  }
}
const mensagemDo = (token, pedido, senha) => `Olá! Aqui é do Laboratório LAMIC. Para seguirmos com o seu atendimento${pedido ? ` (pedido nº ${pedido})` : ""}, leia e assine o Termo de Consentimento pelo link: ${linkDo(token)}`
  + (senha ? `\n\nUse este token para acessar: ${senha}` : "")
  + `\n\nO link vale por ${CONFIG.VALIDADE_MIN} minutos e abre em um único aparelho: abra e assine no mesmo celular. Se errar ${ERROS_ENCERRAM}, o link é encerrado.`;
const ERROS_ENCERRAM = MAX_TOKEN === MAX_CPF ? `o token ou o CPF ${MAX_TOKEN} vezes` : `o token ${MAX_TOKEN} vezes ou o CPF ${MAX_CPF} vezes`;

/* ---------- Aba Atendimento ---------- */
function telaAtendimento(){
  const fixa = perfil.unidade !== "TODAS";
  // a barra branca do topo, a mesma das outras telas da barra lateral (Dashboard, Configurações)
  $("#conteudo").innerHTML = `
    <div class="cfg-top"><h1>Modelos</h1><p>Escolha o modelo do termo, gere o link para o paciente assinar e acompanhe os de hoje</p></div>
    <div class="cfg at-corpo">
    <div class="cols">
      <section class="card">
        <h2>Novo termo</h2>
        <label>Modelo do termo
          <select id="modelo"></select></label>
        <div class="grid2">
          <label>Nº do pedido <span id="pedOpc"></span><input id="pedido" inputmode="numeric" autocomplete="off" placeholder="Ex.: 230054865"></label>
          <label>Unidade
            <select id="unidade" ${fixa ? "disabled" : ""}></select></label>
        </div>
        <div class="unit-hint"><small id="uhint">${fixa ? "Seu usuário gera links só para a sua unidade." : "A unidade é preenchida pelos 2 primeiros dígitos do pedido."}</small></div>
        <label>CPF de quem vai assinar <input id="cpfAss" inputmode="numeric" autocomplete="off" placeholder="000.000.000-00"></label>
        <div class="unit-hint"><small>Paciente menor de idade: CPF do responsável. O termo só é aceito com este CPF.</small></div>
        <div class="err" id="err" role="alert"></div>
        <p class="sem-perm" id="semGerar" hidden>${ICON.cadeado} Seu perfil não gera links. Fale com o administrador.</p>
        <button id="gerar" class="full">${ICON.link} Gerar link</button>
        <div id="res"></div>
      </section>
      <section class="card pv">
        <div class="ph"><h2>Modelo do termo</h2><span><small id="pvinfo"></small><a id="pvopen" target="_blank" rel="noopener">Abrir em nova aba</a></span></div>
        <iframe id="pdfv" title="Prévia do termo em PDF"></iframe>
      </section>
    </div>
    <section class="card hist">
      <div class="lh"><h2>Histórico de hoje</h2><small id="hSub"></small></div>
      <div class="filtros"><input id="hBusca" placeholder="Pedido ou ID do documento" aria-label="Buscar por pedido ou ID">
        <select id="hStatus" aria-label="Status"><option value="">Todos os status</option>${Object.keys(ROT_STATUS).map(s => `<option value="${s}">${NOME_STATUS[s]}</option>`).join("")}</select></div>
      <div id="hLista" class="hist-rola"></div>
      <p class="hint">Recomeça vazio todos os dias.${pode("dados") ? ' Os termos de outros dias ficam em <a href="#configuracoes/dados">Configurações → Dados</a>.' : ""}</p>
    </section>
    </div>
`;
  preencherAtendimento();
  $("#modelo").onchange = mostrarPrevia;

  $("#pedido").oninput = e => {
    e.target.value = digits(e.target.value).slice(0, 15);
    if (fixa || e.target.value.length < 2) return;
    const x = unidadesAtivas().find(y => y[0] === e.target.value.slice(0, 2));
    if (x){ $("#unidade").value = x[0]; $("#uhint").textContent = `Unidade identificada pelo pedido: ${x[0]} – ${x[1]}.`; }
    else $("#uhint").textContent = "Não reconheci a unidade pelos 2 primeiros dígitos. Selecione manualmente.";
  };
  $("#cpfAss").oninput = e => { e.target.value = maskCPF(e.target.value); };
  $("#pedido").onkeydown = $("#cpfAss").onkeydown = e => { if (e.key === "Enter") gerarLink(); };
  $("#gerar").onclick = gerarLink;
  $("#hBusca").oninput = $("#hStatus").onchange = () => desenharHistorico();
  $("#hLista").onclick = e => acaoTermo(e, termosHoje);
  ouvirHoje();
  const relogio = setInterval(() => { if (hojeISO() !== diaHoje) ouvirHoje(); else desenharHistorico(); }, 60000);   // vira o dia e atualiza "Expirado"
  desligar.push(() => { clearInterval(relogio); if (consultaHoje) consultaHoje.off(); consultaHoje = null; });
}

/* Opções do formulário; roda de novo quando o administrador muda as configurações */
function preencherAtendimento(){
  const fixa = perfil.unidade !== "TODAS", mod = $("#modelo"), un = $("#unidade"), mAtual = mod.value, uAtual = fixa ? perfil.unidade : un.value;
  const ativos = todosModelos().filter(m => m.ativo && !m.removido), ms = ativos.filter(termoLiberado), us = unidadesAtivas();
  mod.innerHTML = ms.map(m => `<option value="${esc(m.id)}">${esc(m.nome)}</option>`).join("") || `<option value="">${ativos.length ? "Nenhum termo liberado para o seu usuário" : "Nenhum termo ativo"}</option>`;
  if (ms.some(m => m.id === mAtual)) mod.value = mAtual;
  un.innerHTML = '<option value="">Selecione…</option>' + us.map(x => `<option value="${esc(x[0])}">${esc(x[0])} – ${esc(x[1])}</option>`).join("");
  un.value = us.some(x => x[0] === uAtual) ? uAtual : "";
  if (fixa) $("#uhint").textContent = un.value ? "Seu usuário gera links só para a sua unidade." : "Sua unidade está desativada ou foi apagada. Fale com o administrador.";
  $("#pedOpc").textContent = pedidoObrigatorio() ? "" : "(opcional)";
  if (!$("#gerar").dataset.ocupado) $("#gerar").disabled = !pode("gerar");
  $("#semGerar").hidden = pode("gerar");
  if ($("#pdfv").dataset.id !== mod.value) mostrarPrevia();
}
async function mostrarPrevia(){
  const id = $("#modelo").value, fr = $("#pdfv"), info = $("#pvinfo"), abrir = $("#pvopen");
  fr.dataset.id = id; abrir.hidden = true; info.textContent = id ? "Carregando…" : ""; fr.removeAttribute("src");
  if (!id) return;
  const atual = () => $("#pdfv") === fr && fr.dataset.id === id;   // a pessoa pode ter trocado de termo enquanto carregava
  try {
    const r = await carregarModelo(id); if (!atual()) return;
    if (!r) throw new Error("arquivo não encontrado");
    const u = urlModelo(id, r.bytes); fr.src = u + "#toolbar=0&navpanes=0&view=FitH"; abrir.href = u; abrir.hidden = false;
    info.textContent = `PDF · ${r.m.paginas} página${r.m.paginas > 1 ? "s" : ""} · assinatura na ${r.m.paginaAssinatura ? "pág. " + r.m.paginaAssinatura : "página de assinatura"}`;
  } catch(e){ if (atual()){ info.textContent = "Não foi possível abrir: " + msgErro(e); delete fr.dataset.id; } }
}

async function gerarLink(){
  const err = m => { $("#err").textContent = m; }, b = $("#gerar");
  const modelo = $("#modelo").value, pedido = digits($("#pedido").value), unidade = $("#unidade").value, cpf = $("#cpfAss").value;
  if (!pode("gerar")) return err("Seu perfil não tem permissão para gerar links.");
  if (!modelo) return err(perfil.termos ? "Nenhum termo liberado para o seu usuário. Fale com o administrador." : "Nenhum termo ativo. Peça ao administrador para ativar um termo.");
  if (pedido && pedido.length < 4) return err("Número do pedido incompleto: use pelo menos 4 dígitos.");
  if (!pedido && pedidoObrigatorio()) return err("Informe o número do pedido.");
  if (!unidade) return err("Selecione a unidade.");
  if (!digits(cpf)) return err("Informe o CPF de quem vai assinar.");
  if (!cpfValido(cpf)) return err("CPF inválido. Confira os números.");
  err(""); b.disabled = true; b.dataset.ocupado = "1"; b.innerHTML = "Gerando…"; mostrarCarga("Gerando o link…");
  try {
    const token = aleatorioHex(20), senha = gerarSenha(), id = aleatorioHex(5).toUpperCase(), agora = Math.round(agoraServidor());
    const publico = {id, modelo, pedido, unidade, criadoEm: TS(), expiraEm: agora + CONFIG.VALIDADE_MIN * 6e4, status: "PENDENTE"};
    if (cfgLiberada) publico.unidadeNome = UNIDADES.find(u => u[0] === unidade)[1];   // o PDF assinado não muda se a unidade for renomeada
    await db.ref("termos/" + token).set({
      uc: unidade + "_" + agora,
      up: unidade + "_" + pedido,
      criadoPor: {uid: usuarioFb.uid, nome: String(perfil.nome).slice(0, 80)},
      senha, acesso: {n: 0}, cpfEsperado: maskCPF(cpf), conferencia: {n: 0},
      publico
    });
    auditar("LINK_GERADO", {token, pedido, unidade}, nomeModelo(modelo));
    const link = linkDo(token);
    const msg = mensagemDo(token, pedido, senha);
    $("#res").innerHTML = `<div class="res">
      <h3>${ICON.ok} Link gerado${pedido ? " · pedido " + esc(pedido) : ""}</h3>
      <div class="linkbox">${esc(link)}</div>
      <p class="senha-pac">Use este token para acessar: <b>${esc(senha)}</b></p>
      <div class="row">
        <button id="cpMsg">${ICON.copy} Copiar mensagem com o token</button>
        <button class="sec" id="cpLink">Copiar só o link</button>
        <a class="btn sec" href="${esc(link)}" target="_blank" rel="noopener" title="Só abre a tela do token. Não digite o token aqui: o link abre em um único aparelho e ficaria preso a este computador">${ICON.open} Testar como paciente</a>
      </div>
      <p class="hint">Cole a mensagem no WhatsApp do paciente. Sem o token ele não abre o termo, e só assina com o CPF informado. O link vale ${CONFIG.VALIDADE_MIN} minutos, abre em um único aparelho e só pode ser assinado uma vez. Se o paciente errar ${ERROS_ENCERRAM}, o link é encerrado.</p>
      <p class="hint aviso-teste">Ao testar como paciente, não digite o token: depois de digitado, o link fica preso a este computador e o paciente não consegue mais abrir.</p></div>`;
    $("#cpLink").onclick = async () => { await copiar(link); $("#cpLink").textContent = "Link copiado"; registrarEvento(token, "COPIADO", "só o link, por " + perfil.nome); auditar("MENSAGEM_COPIADA", {token, pedido, unidade}, "só o link"); };
    $("#cpMsg").onclick  = async () => { await copiar(msg);  $("#cpMsg").textContent = "Mensagem copiada"; registrarEvento(token, "COPIADO", "mensagem com token, por " + perfil.nome); auditar("MENSAGEM_COPIADA", {token, pedido, unidade}, "mensagem com o token"); };
    $("#pedido").value = ""; $("#cpfAss").value = "";
    if (perfil.unidade === "TODAS"){ $("#unidade").value = ""; $("#uhint").textContent = "A unidade é preenchida pelos 2 primeiros dígitos do pedido."; }
  } catch(e){ err(/permission/i.test(String(e && (e.code || e.message))) ? "O banco recusou o link. Verifique se as regras novas (regras-database.json) foram publicadas no Firebase." : "Não foi possível gerar o link: " + msgErro(e)); }
  delete b.dataset.ocupado; b.disabled = !pode("gerar"); b.innerHTML = `${ICON.link} Gerar link`; fimCarga();
}

/* ---------- Histórico do dia (embaixo do Gerar link) ----------
   Só os links gerados hoje; vira sozinho à meia-noite. O restante fica em Configurações → Dados. */
let consultaHoje = null, diaHoje = "", termosHoje = [], estadoLista = new Map();
function ouvirHoje(){
  if (consultaHoje) consultaHoje.off();
  diaHoje = hojeISO(); estadoLista = new Map(); termosHoje = [];
  const de = Date.parse(diaHoje + "T00:00:00-03:00"), un = perfil.unidade, ref = db.ref("termos");
  const q = un === "TODAS" ? ref.orderByChild("publico/criadoEm").startAt(de) : ref.orderByChild("uc").startAt(un + "_" + de).endAt(un + "_~");
  consultaHoje = q;
  q.on("value", snap => {
    const arr = [];
    snap.forEach(c => { const v = c.val(); if (v && v.publico) arr.push(Object.assign({token: c.key}, v)); });
    arr.sort((a, b) => (b.publico.criadoEm || 0) - (a.publico.criadoEm || 0));
    const novos = arr.filter(t => { const a = estadoLista.get(t.token); return a && a !== "ASSINADO" && t.publico.status === "ASSINADO"; });
    arr.forEach(t => estadoLista.set(t.token, t.publico.status));
    if (novos.length) toast(novos[0].publico.pedido ? `Pedido ${novos[0].publico.pedido} assinado` : "Termo assinado");
    termosHoje = arr; desenharHistorico(new Set(novos.map(t => t.token)));
    if ($("#rastreio")) atualizarRastreio();
  }, e => { const el = $("#hLista"); if (el) el.innerHTML = `<p class="vazio erro">${esc(msgErro(e))}</p>`; });
  desenharHistorico();
}
function desenharHistorico(flash = new Set()){
  const el = $("#hLista"); if (!el) return;
  const q = $("#hBusca").value.trim().toUpperCase(), s = $("#hStatus").value;
  const l = termosHoje.filter(t => (!s || statusReal(t.publico) === s) && (!q || String(t.publico.pedido).includes(q) || t.publico.id.includes(q)));
  const as = termosHoje.filter(t => t.publico.status === "ASSINADO").length;
  $("#hSub").textContent = `${diaHoje.split("-").reverse().join("/")} · ${termosHoje.length} gerado${termosHoje.length === 1 ? "" : "s"} · ${as} assinado${as === 1 ? "" : "s"}`;
  el.innerHTML = !l.length ? `<p class="vazio">${termosHoje.length ? "Nenhum termo neste filtro." : "Nenhum termo gerado hoje."}</p>`
    : `<table class="tb"><thead><tr><th>Pedido</th><th>Termo</th><th>UC</th><th>Gerado</th><th>Status</th><th>Ações</th></tr></thead><tbody>${l.map(t => {
      const p = t.publico;
      return `<tr data-token="${esc(t.token)}" class="${flash.has(t.token) ? "flash" : ""}"><td><b>${esc(p.pedido || "Sem nº")}</b><br><small>${esc(p.id)}</small></td><td>${esc(nomeModelo(p.modelo))}</td><td>${esc(p.unidade)}</td>
        <td>${esc(fmtHora(p.criadoEm))}<br><small>${esc(t.criadoPor ? t.criadoPor.nome : "")}</small></td><td>${tagStatus(t)}</td><td>${acoesTermo(t)}</td></tr>`; }).join("")}</tbody></table>`;
}

/* Status e botões de um termo: usados no Histórico e em Configurações → Dados */
const ROT_STATUS = {PENDENTE: "pend", ASSINADO: "ok", EXPIRADO: "exp", BLOQUEADO: "blq", CANCELADO: "can"};
const NOME_STATUS = {PENDENTE: "Pendente", ASSINADO: "Assinado", EXPIRADO: "Expirado", BLOQUEADO: "Bloqueado", CANCELADO: "Cancelado"};
const tagStatus = t => { const st = statusReal(t.publico); return `<span class="st ${ROT_STATUS[st] || ""}">${esc(NOME_STATUS[st] || st)}</span>`; };
function statusTermo(t){
  const p = t.publico, st = statusReal(p), c = t.cancelamento;
  const quando = st === "ASSINADO" ? fmt(p.assinadoEm) : st === "CANCELADO" ? (c ? fmt(c.em) + " · " + c.nome : "") : st === "EXPIRADO" ? "venceu " + fmt(p.expiraEm) : st === "BLOQUEADO" ? "encerrado por tentativas erradas " + fmt(p.bloqueadoEm) : t.abertoEm ? "aberto pelo paciente " + fmt(t.abertoEm) : "ainda não aberto";
  return `${tagStatus(t)}<br><small>${esc(quando)}</small>`;
}
function acoesTermo(t){
  const st = statusReal(t.publico), id = esc(t.publico.id), b = [];
  if (st === "ASSINADO" && pode("baixar")) b.push(`<button class="ic dl" data-act="dl" title="Baixar termo assinado" aria-label="Baixar termo assinado do documento ${id}">${ICON.dl}</button>`);
  if (st === "PENDENTE" && pode("copiar")) b.push(`<button class="ic" data-act="copy" title="Copiar a mensagem de novo (link e token)" aria-label="Copiar a mensagem do documento ${id}">${ICON.copy}</button>`);
  if (pode("rastreio")) b.push(`<button class="ic" data-act="ver" title="Ver o rastreio" aria-label="Ver o rastreio do documento ${id}">${ICON.olho}</button>`);
  return `<div class="stc">${b.join("") || "—"}</div>`;
}
async function acaoTermo(e, lista, depois){
  const b = e.target.closest("[data-act]"); if (!b) return;
  const token = b.closest("tr").dataset.token, t = lista.find(x => x.token === token); if (!t) return;
  const act = b.dataset.act, p = t.publico;
  if (!pode({copy: "copiar", ver: "rastreio", dl: "baixar"}[act])) return toast("Seu perfil não tem permissão para isso.", true);
  if (act === "copy"){
    await copiar(mensagemDo(token, p.pedido, t.senha)); toast(t.senha ? "Mensagem copiada, com link e token" : "Mensagem copiada");
    registrarEvento(token, "COPIADO", "mensagem copiada de novo, por " + perfil.nome); auditar("MENSAGEM_COPIADA", {token, pedido: p.pedido, unidade: p.unidade}, "mensagem copiada de novo"); return;
  }
  if (act === "ver") return abrirRastreio(token, depois);
  if (act === "dl"){
    b.disabled = true; mostrarCarga("Preparando o PDF assinado…");
    try { await baixarAssinado(token); } catch(err){ registrarErro("PDF assinado", err); toast("Não foi possível gerar o PDF: " + msgErro(err), true); }
    finally { fimCarga(); }
    b.disabled = false;
  }
}

/* ---------- Rastreio de um termo (botão do olho) ----------
   Junta o que o painel gravou e o que a página do paciente registrou em termos/{token}/eventos */
const ROT_RASTRO = {
  GERADO: ["Link gerado", "ok"], ABERTO: ["Paciente abriu o link", ""], TOKEN_ERRADO: ["Token incorreto", "erro"], TOKEN_OK: ["Token conferido", "ok"],
  BLOQUEADO: ["Link encerrado por excesso de tentativas", "erro"], OUTRO_APARELHO: ["Tentaram abrir o link em outro aparelho (recusado)", "erro"], CPF_ERRADO: ["CPF não conferiu com o informado no atendimento", "erro"], CPF_OK: ["CPF conferido", "ok"],
  ASSINATURA_FALHOU: ["Tentou assinar, mas não concluiu", "erro"], ASSINADO: ["Termo assinado", "ok"], COPIADO: ["Mensagem copiada", ""], PDF_BAIXADO: ["PDF assinado baixado", ""],
  CANCELADO: ["Link cancelado", "erro"], EXPIRADO: ["Link expirou", "erro"], ABERTO_ANTIGO: ["Paciente abriu o link", ""]
};
let rastreioToken = null, rastreioDepois = null, rastreioVisto = "", rastreioJan = null;
function abrirRastreio(token, depois){
  rastreioToken = token; rastreioDepois = depois; rastreioVisto = "";
  const j = rastreioJan = abrirJanela({id: "rastreio", titulo: "Rastreio do termo", sub: "Carregando…", classe: "rastreio"});
  j.corpo.id = "rsCorpo"; j.corpo.innerHTML = '<p class="vazio">Carregando…</p>';
  $(".jan-x", j.d).id = "rsX";
  atualizarRastreio();
}
async function atualizarRastreio(){
  const token = rastreioToken, el = $("#rsCorpo"), j = rastreioJan; if (!el) return;
  let t;
  try { t = (await db.ref("termos/" + token).once("value")).val(); } catch(e){ el.innerHTML = `<p class="vazio erro">${esc(msgErro(e))}</p>`; return; }
  if (!$("#rsCorpo") || rastreioToken !== token || !t) return;
  const visto = JSON.stringify(t); if (visto === rastreioVisto) return;   // nada mudou neste termo: não redesenha
  rastreioVisto = visto;
  const p = t.publico, st = statusReal(p), c = t.cancelamento, ev = [];
  ev.push({em: p.criadoEm, tipo: "GERADO", detalhe: "por " + (t.criadoPor ? t.criadoPor.nome : "—")});
  Object.values(t.eventos || {}).forEach(x => ev.push(x));
  if (t.abertoEm && !ev.some(x => x.tipo === "ABERTO")) ev.push({em: t.abertoEm, tipo: "ABERTO_ANTIGO", detalhe: "primeira abertura"});
  if (st === "ASSINADO" && !ev.some(x => x.tipo === "ASSINADO")) ev.push({em: p.assinadoEm, tipo: "ASSINADO", detalhe: ""});
  if (c) ev.push({em: c.em, tipo: "CANCELADO", detalhe: "por " + c.nome});
  if (st === "EXPIRADO") ev.push({em: p.expiraEm, tipo: "EXPIRADO", detalhe: "sem assinatura"});
  ev.sort((a, b) => (a.em || 0) - (b.em || 0));
  const fim = st === "ASSINADO" ? ["Assinado em", fmt(p.assinadoEm)] : st === "CANCELADO" ? ["Cancelado em", fmt(c && c.em)] : st === "BLOQUEADO" ? ["Encerrado em", fmt(p.bloqueadoEm)] : [st === "EXPIRADO" ? "Venceu em" : "Vence em", fmt(p.expiraEm)];
  const info = [["Pedido", p.pedido || "Sem nº"], ["Documento", p.id], ["Unidade", nomeUnidade(p.unidade)], ["Termo", nomeModelo(p.modelo), "largo"],
    ["Gerado em", fmt(p.criadoEm)], ["Gerado por", t.criadoPor ? t.criadoPor.nome : "—"], fim];
  j.subtitulo(`${p.pedido ? "Pedido " + p.pedido : "Sem nº do pedido"} · Documento ${p.id}`);
  j.topo.innerHTML = tagStatus(t);
  const copia = st === "PENDENTE" && pode("copiar"), cancela = st === "PENDENTE" && pode("cancelar");
  el.innerHTML = secaoJanela(ICON.file, "Informações", `<dl class="rs-info">${info.map(([k, v, cl]) => `<div${cl ? ` class="${cl}"` : ""}><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`)
    + secaoJanela(ICON.hist, "Rastreabilidade", `<ol class="rastro">${ev.map(x => { const [rot, cls] = ROT_RASTRO[x.tipo] || [x.tipo, ""]; return `<li class="${cls}"><time>${esc(fmtS(x.em))}</time><b>${esc(rot)}</b>${x.detalhe ? `<small>${esc(x.detalhe)}</small>` : ""}</li>`; }).join("")}</ol>
      <p class="hint rs-nota">Os passos do paciente são registrados pelo aparelho dele. O status e a assinatura são conferidos pelo banco.</p>`, `<small>${ev.length} registro${ev.length === 1 ? "" : "s"}</small>`)
    + (copia || cancela ? `<div class="jan-acoes">${copia ? `<button type="button" class="sec" id="rsCopia">${ICON.copy} Copiar a mensagem de novo</button>` : ""}${cancela ? `<button type="button" class="sec perigo" id="rsCancela">${ICON.x} Cancelar este link</button>` : ""}</div>` : "");
  if (copia) $("#rsCopia").onclick = async () => { await copiar(mensagemDo(token, p.pedido, t.senha)); toast("Mensagem copiada, com link e token"); registrarEvento(token, "COPIADO", "mensagem copiada de novo, por " + perfil.nome); auditar("MENSAGEM_COPIADA", {token, pedido: p.pedido, unidade: p.unidade}, "mensagem copiada de novo, no rastreio"); };
  if (!cancela) return;
  $("#rsCancela").onclick = async () => {
    const b = $("#rsCancela");
    if (!b.classList.contains("armado")){ b.classList.add("armado"); b.textContent = "Clique de novo para cancelar"; setTimeout(() => { if (b.isConnected){ b.classList.remove("armado"); b.innerHTML = `${ICON.x} Cancelar este link`; } }, 4000); return; }
    b.disabled = true; mostrarCarga("Cancelando o link…");
    try {
      await db.ref().update({
        ["termos/" + token + "/publico/status"]: "CANCELADO",
        ["termos/" + token + "/cancelamento"]: {em: TS(), uid: usuarioFb.uid, nome: String(perfil.nome).slice(0, 80)}
      });
      auditar("LINK_CANCELADO", {token, pedido: p.pedido, unidade: p.unidade});
      toast("Link cancelado"); if (rastreioDepois) rastreioDepois(); atualizarRastreio();
    } catch(err){ toast("Não foi possível cancelar: " + msgErro(err), true); b.disabled = false; }
    finally { fimCarga(); }
  };
}

/* O PDF é refeito a partir dos dados gravados e conferido pelo SHA-256 registrado na assinatura */
async function baixarAssinado(token){
  const [ts, as] = await Promise.all([db.ref("termos/" + token).once("value"), db.ref("assinaturas/" + token).once("value")]);
  const t = ts.val(), png = as.val() && as.val().png;
  if (!t || !t.assinatura || !png) throw new Error("dados da assinatura não encontrados");
  const a = t.assinatura;
  const r = Object.assign({}, t.publico, {cpf: a.cpf, nascimento: a.nascimento, ip: a.ip, dispositivo: a.dispositivo, hash: a.hashConteudo, hashModelo: a.hashModelo, assinatura: png});
  const mod = await carregarModelo(r.modelo); if (!mod) throw new Error("arquivo do termo não encontrado");
  let bytes = await gerarPdfAssinado(r, mod.m, mod.bytes), hash = await sha256(bytes);
  if (hash !== a.hashPdf){   // assinado antes da logo no cabeçalho: refaz no layout daquela época
    const antes = await gerarPdfAssinado(r, mod.m, mod.bytes, false, 1), h1 = await sha256(antes);
    if (h1 === a.hashPdf){ bytes = antes; hash = h1; }
  }
  const confere = hash === a.hashPdf;
  baixarArquivo(bytes, `Termo assinado - ${r.pedido ? "Pedido " + r.pedido : "sem pedido"} - ${r.id}.pdf`);
  auditar("PDF_BAIXADO", {token, pedido: r.pedido, unidade: r.unidade}, confere ? "integridade conferida" : "ATENÇÃO: hash diferente do registrado");
  registrarEvento(token, "PDF_BAIXADO", "por " + perfil.nome + (confere ? " · conferido: idêntico ao assinado" : " · ATENÇÃO: diferente do registrado"));
  if (confere) toast("PDF baixado · conferido: idêntico ao assinado");
  else toast("Atenção: o PDF gerado difere do registrado na assinatura (o modelo do termo pode ter mudado).", true);
}

/* ---------- Contas de acesso (somente ADMIN de TODAS as unidades) ---------- */
let appSecundario = null;
function authSecundario(){   // cria contas sem desconectar o administrador
  if (!appSecundario){
    appSecundario = firebase.initializeApp(CONFIG.firebase, "cadastro");
    if (CONFIG.EMULADOR) appSecundario.auth().useEmulator("http://127.0.0.1:9099");
  }
  return appSecundario.auth();
}
/* Conta nova no Firebase para outra pessoa, com uma senha aleatória que ninguém fica sabendo:
   a pessoa cria a própria senha pelo link que o sistema manda para o e-mail dela. */
async function criarContaAuth(email, nome){
  const sec = authSecundario();
  const cred = await sec.createUserWithEmailAndPassword(email, aleatorioHex(16) + "!Aa1");
  try { await cred.user.updateProfile({displayName: nome}); } catch(e){}
  const uid = cred.user.uid; await sec.signOut();
  return uid;
}
/* O navegador não apaga a conta de outra pessoa no Firebase: o e-mail de um usuário apagado ou de
   um cadastro recusado continua com conta. Cadastrar de novo esse e-mail reaproveita a mesma conta (uid). */
async function contaAntiga(email){
  const u = todosUsuarios.find(x => normEmail(x.email) === email);
  if (u) return u.uid;
  try { let uid = null; (await db.ref("cadastros").once("value")).forEach(c => { if (!uid && normEmail((c.val() || {}).email) === email) uid = c.key; }); return uid; }
  catch(e){ return null; }
}

/* =====================================================
   JANELA (pop-up) com faixa azul no topo
   Usada no rastreio, nos termos, nas unidades e nos usuários.
   fixa: true não fecha ao clicar fora (formulários).
   ===================================================== */
let seqJanela = 0;
function abrirJanela({id = "", titulo, sub = "", topo = "", classe = "", fixa = false, avatar = ""}){
  const ant = id && document.getElementById(id);
  if (ant && ant._fechar) ant._fechar();
  const d = document.createElement("div"), n = "janT" + (++seqJanela), botao = document.activeElement;
  d.className = "modal"; if (id) d.id = id;
  d.innerHTML = `<div class="card modal-c modal-g jan ${classe}" role="dialog" aria-modal="true" aria-labelledby="${n}">
    <header class="jan-cab">${avatar ? `<span class="jan-av" aria-hidden="true">${esc(avatar)}</span>` : ""}<div class="jan-tit"><h2 id="${n}"></h2><p class="jan-sub"></p></div><div class="jan-topo">${topo}</div>
      <button type="button" class="ic jan-x" title="Fechar" aria-label="Fechar">${ICON.x}</button></header>
    <div class="jan-corpo modal-rola"></div></div>`;
  const sp = $(".jan-sub", d), subtitulo = s => { sp.textContent = s || ""; sp.hidden = !s; };
  $("h2", d).textContent = titulo; subtitulo(sub);
  document.body.appendChild(d);
  const fechar = () => {
    if (!d.isConnected) return;
    d.remove(); if (botao && botao.isConnected) botao.focus();
  };
  // o X, o clique fora e o Esc perguntam antes se há algo mudado; fechar (Cancelar, depois de salvar) fecha direto
  const pedir = () => fecharPedindo(d, fechar);
  d._fechar = fechar;   // o Esc fecha a janela aberta por último (ver o Esc, perto das rotas)
  d._pedir = pedir;
  desligar.push(fechar);
  let fora = false;   // só fecha se o clique começou e terminou fora da janela
  d.onpointerdown = e => { fora = e.target === d; };
  d.onclick = e => { if (!fixa && fora && e.target === d) pedir(); };
  $(".jan-x", d).onclick = pedir;   // o Enter no X (pelo teclado) também chega aqui
  $(".jan-x", d).focus();
  return {d, corpo: $(".jan-corpo", d), topo: $(".jan-topo", d), subtitulo, fechar};
}
/* Alterações não salvas: o X, o clique fora (onde ele fecha) e o Esc perguntam antes de fechar uma janela
   com campos mudados. "Salvar" clica no botão de gravar da janela (as validações de sempre: faltando algo,
   ela fica aberta mostrando o erro); "Cancelar" fecha sem salvar; Esc, o X ou o clique fora do aviso
   voltam para o que a pessoa estava fazendo. O botão de gravar leva data-salvar; sem ele, ou sem nada
   mudado, fecha direto. Os botões "Cancelar" das janelas e o fechar do próprio sistema (depois de
   salvar) não perguntam. Cada campo guarda o valor que tinha no primeiro toque ou foco; mudou = algum
   está diferente disso agora (digitar e apagar = não mudou). d._mudou() conta o que não é campo
   (no termo, o lugar da assinatura marcado na página). */
const ORIGINAL = new WeakMap();
const campoAviso = el => !!el && !!el.matches && el.matches("input:not([type=hidden],[type=button],[type=submit],[type=reset],[type=search]),select,textarea");
const valorCampo = el => el.type === "checkbox" || el.type === "radio" ? (el.checked ? "1" : "0")
  : el.type === "file" ? [...(el.files || [])].map(f => f.name + ":" + f.size).join("|") : el.value;
function guardarOriginal(el){
  if (!campoAviso(el)) return;
  if (el.type === "radio" && el.name)   // marcar um rádio desmarca o outro: guarda o grupo todo
    (el.form || document).querySelectorAll("input[type=radio]").forEach(r => { if (r.name === el.name && !ORIGINAL.has(r)) ORIGINAL.set(r, valorCampo(r)); });
  else if (!ORIGINAL.has(el)) ORIGINAL.set(el, valorCampo(el));
}
document.addEventListener("focusin", e => guardarOriginal(e.target), true);
document.addEventListener("pointerdown", e => {
  const t = e.target; if (!t || !t.closest) return;
  guardarOriginal(t);
  const l = t.closest("label"); if (l && l.control) guardarOriginal(l.control);
}, true);
const camposMudaram = raiz => [...raiz.querySelectorAll("input,select,textarea")].some(el => ORIGINAL.has(el) && campoAviso(el) && valorCampo(el) !== ORIGINAL.get(el));
let avisoJan = null;
function avisoNaoSalvo(salvar, descartar){
  if (avisoJan && avisoJan.d.isConnected) return;
  const j = avisoJan = abrirJanela({titulo: "Alterações não salvas", classe: "jan-p jan-aviso"});
  const cx = $(".jan", j.d), n = "avT" + seqJanela;
  cx.setAttribute("role", "alertdialog"); cx.setAttribute("aria-describedby", n);
  $(".jan-x", j.d).title = "Voltar para a edição"; $(".jan-x", j.d).setAttribute("aria-label", "Voltar para a edição");
  j.corpo.innerHTML = `<p class="jan-txt" id="${n}">Você mudou algo que ainda não foi salvo.</p>
    <p class="hint av-dica">“Salvar” grava e fecha. “Cancelar” fecha sem salvar. Esc volta para o que você estava fazendo.</p>
    <div class="jan-acoes"><button type="button" class="sec" data-av="cancelar">Cancelar</button><button type="button" data-av="salvar">${ICON.ok} Salvar</button></div>`;
  $('[data-av="cancelar"]', j.corpo).onclick = () => { j.fechar(); descartar(); };
  $('[data-av="salvar"]', j.corpo).onclick = () => { j.fechar(); salvar(); };
  $('[data-av="salvar"]', j.corpo).focus();
}
function fecharPedindo(d, fechar){
  const b = d.querySelector("[data-salvar]");
  if (!b || b.disabled || !(camposMudaram(d) || (d._mudou && d._mudou()))) return fechar();
  avisoNaoSalvo(() => { if (b.isConnected && !b.disabled) b.click(); }, fechar);
}
/* Seção da janela: título numa faixa azul clara, conteúdo embaixo */
const secaoJanela = (icone, titulo, conteudo, extra = "") => `<section class="jan-sec"><h3 class="jan-sec-t">${icone}<span>${titulo}</span>${extra}</h3><div class="jan-sec-c">${conteudo}</div></section>`;
/* Confirmação de algo que não se desfaz (apagar). aviso pode ser texto ou uma promessa de texto. */
function confirmar({titulo, sub, texto, aviso = "", botao, acao, icone = ICON.lixo, classeOk = "perigo-f"}){
  const j = abrirJanela({titulo, sub, classe: "jan-p"});
  j.corpo.innerHTML = `<p class="jan-txt"></p><div class="jan-alerta"></div><div class="err" role="alert"></div>
    <div class="jan-acoes"><button type="button" class="sec" data-volta>Voltar</button><button type="button" class="${classeOk}" data-ok>${icone}<span></span></button></div>`;
  $(".jan-txt", j.corpo).textContent = texto;
  $("[data-ok] span", j.corpo).textContent = botao;
  Promise.resolve(aviso).then(a => { if (j.d.isConnected) $(".jan-alerta", j.corpo).textContent = a || ""; });
  $("[data-volta]", j.corpo).onclick = j.fechar;
  $("[data-ok]", j.corpo).onclick = async e => {
    const b = e.currentTarget; b.disabled = true;
    try { if (await comCarga(icone === ICON.lixo ? "Apagando…" : "Salvando…", acao)) return j.fechar(); }
    catch(err){ $(".err", j.corpo).textContent = "Não foi possível concluir: " + msgErro(err); }
    b.disabled = false;
  };
  return j;
}
/* Interruptor de ligar e desligar (um checkbox com cara de chave) */
const interruptor = (attrs, ligado, rotulo, travado = false) => `<input type="checkbox" class="tg" role="switch" ${attrs} ${ligado ? "checked" : ""} ${travado ? "disabled" : ""} aria-label="${esc(rotulo)}">`;
const linhaChave = (titulo, desc, chaveHtml) => `<div class="linha"><div class="linha-txt"><b>${titulo}</b><small>${desc}</small></div>${chaveHtml}</div>`;

/* =====================================================
   CONFIGURAÇÕES · Gerais, Usuários, Termos e Dados
   Endereço: #configuracoes/{aba}/{subaba}
   ===================================================== */
function abasConfig(){
  const geral = ehAdminGeral(), l = [];
  if (geral) l.push({id: "gerais", nome: "Gerais", sub: "O que vale para todas as solicitações.", dica: "Pedido e unidades.",
    subs: [["solicitacao", "Solicitação", cfgSolicitacao], ["unidades", "Unidades", cfgUnidades]]});
  if (geral) l.push({id: "usuario", nome: "Usuários", sub: "Quem acessa o sistema e o que cada perfil pode fazer.", dica: "Acessos, senhas e permissões.",
    subs: [["lista", "Grupos", cfgUsuarios], ["gerenciar", "Gerenciar", cfgGerenciar], ["permissoes", "Permissões", cfgPermissoes]]});
  else l.push({id: "usuario", nome: "Usuário", sub: "Seus dados de acesso.", dica: "Sua senha.", subs: [["meu", "Meu usuário", cfgMeuUsuario]]});
  if (geral) l.push({id: "termos", nome: "Termos", sub: "Os PDFs que podem ser escolhidos no Atendimento.", dica: "Cadastro dos termos em PDF.",
    subs: [["cadastrados", "Cadastrados", cfgTermos], ["novo", "Novo termo", cfgNovoTermo]]});
  if (pode("dados")) l.push({id: "dados", nome: "Dados", sub: perfil.unidade === "TODAS" ? "Status de todos os termos gerados." : "Status de todos os termos da sua unidade.", dica: "Auditoria dos termos.",
    subs: [["termos", "Status dos termos", cfgDados]].concat(geral ? [["historico", "Histórico de eventos", cfgHistorico]] : [])});
  return l;
}
function telaConfiguracoes(){
  const [, a, s, quem] = location.hash.slice(1).split("/"), abas = abasConfig();
  // #configuracoes/usuario/perfil/{uid}: perfil e atividade de um usuário (só o administrador de Todas as unidades)
  if (a === "usuario" && s === "perfil" && quem && ehAdminGeral()){ let uid = ""; try { uid = decodeURIComponent(quem); } catch(_){} return telaPerfilUsuario(uid); }
  const aba = abas.find(x => x.id === a) || abas[0], sub = aba.subs.find(x => x[0] === s) || aba.subs[0];
  $("#conteudo").innerHTML = `
    <div class="cfg-top"><h1>Configurações</h1><p>Solicitação, usuários, termos e dados</p></div>
    <div class="cfg"><section class="cfg-painel">
      <h2 class="cfg-tit">${aba.nome}</h2><p class="cfg-sub">${aba.sub}</p>
      <div class="cfg-barra"><span class="cfg-rot">Configurações</span>
        <nav class="cfg-seg" aria-label="Configurações">${abas.map(x => `<a href="#configuracoes/${x.id}" ${x === aba ? 'aria-current="page"' : ""}>${x.nome}</a>`).join("")}</nav>
        <span class="cfg-dica">${aba.dica}</span></div>
      <nav class="cfg-subs" aria-label="${aba.nome}">${aba.subs.map(x => `<a href="#configuracoes/${aba.id}/${x[0]}" ${x === sub ? 'aria-current="page"' : ""}>${x[1]}</a>`).join("")}</nav>
      ${ehAdminGeral() && !cfgLiberada ? `<div class="cfg-aviso">${ICON.alert}<span><b>Regras do banco desatualizadas</b> Publique o arquivo regras-database.json no Firebase para salvar configurações, unidades, termos e permissões.</span></div>` : ""}
      <div id="cfgCorpo"></div>
    </section></div>`;
  sub[2]();
  pintarPedidos();
}
async function salvarConfig(gravar, ok, detalhe, evento = "CONFIG_SALVA", carregando = "Salvando…"){
  try { await comCarga(carregando, gravar); auditar(evento, {}, detalhe); toast(ok); return true; }
  catch(e){ toast("Não foi possível salvar: " + msgErro(e), true); return false; }
}

/* ---------- Gerais · Solicitação ---------- */
function cfgSolicitacao(){
  $("#cfgCorpo").innerHTML = `<section class="card"><h2>Solicitação</h2>
    <p class="hint">Ligue ou desligue o que é exigido para gerar o link no Atendimento.</p>
    <div class="linhas">${linhaChave("Exigir o número do pedido", "Desligado, o colaborador pode gerar o link sem informar o pedido.", interruptor('id="cPedido"', pedidoObrigatorio(), "Exigir o número do pedido"))}</div></section>`;
  $("#cPedido").onchange = async e => {
    const v = e.target.checked;
    if (!await salvarConfig(() => db.ref("config/geral/pedidoObrigatorio").set(v), v ? "Pedido agora é obrigatório" : "Pedido agora é opcional", "pedido obrigatório = " + v)) e.target.checked = !v;
  };
}

/* ---------- Gerais · Unidades ----------
   Apagar tira a unidade da lista e do Atendimento. Os termos já gerados guardam o código
   e o nome da unidade, então os PDFs assinados não mudam. */
function cfgUnidades(){
  $("#cfgCorpo").innerHTML = `<section class="card"><div class="lh"><h2>Unidades cadastradas</h2>
      <button type="button" class="ic mais" id="unNova" title="Adicionar unidade" aria-label="Adicionar unidade">${ICON.mais}</button></div>
    <p class="hint">O código são os 2 primeiros dígitos do número do pedido. Unidade desativada não aparece no Atendimento.</p>
    <div id="cfgUnidades"></div></section>`;
  desenharUnidades();
  ouvirUsuarios(() => desenharUnidades());   // quantos colaboradores em cada unidade
  $("#unNova").onclick = () => formUnidade(null);
  $("#cfgUnidades").onclick = e => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const u = UNIDADES.find(x => x[0] === b.closest("[data-cod]").dataset.cod); if (!u) return;
    if (b.dataset.act === "editar") formUnidade(u); else if (b.dataset.act === "equipe") abrirEquipe(u); else apagarUnidade(u);
  };
  $("#cfgUnidades").onchange = async e => {
    if (!e.target.matches("[data-ativa]")) return;
    const c = e.target.closest("[data-cod]").dataset.cod, u = UNIDADES.find(x => x[0] === c), v = e.target.checked;
    if (!await gravarUnidade(c, u[1], v, v ? "Unidade ativada" : "Unidade desativada") && $("#cfgUnidades")) desenharUnidades();
  };
}
function gravarUnidade(cod, nome, ativa, ok){
  return gravarUnidades({["config/unidades/" + cod]: {nome, ativa}}, ok, `unidade ${cod} – ${nome} · ${ativa ? "ativa" : "inativa"}`);
}
function gravarUnidades(muda, ok, detalhe){
  const todas = {};   // grava a lista inteira: na 1ª vez, leva junto as unidades que vinham no sistema
  UNIDADES.forEach(u => { todas["config/unidades/" + u[0]] = {nome: u[1], ativa: u[2] !== false}; });
  return salvarConfig(() => db.ref().update(Object.assign(todas, muda)), ok, detalhe);
}
function desenharUnidades(){
  const el = $("#cfgUnidades"); if (!el) return;
  el.innerHTML = `<ul class="linhas">${UNIDADES.map(u => { const at = u[2] !== false, n = listaUsuarios.filter(x => x.unidade === u[0]).length; return `<li class="linha${at ? "" : " fora"}" data-cod="${esc(u[0])}">
      <span class="un-cod">${esc(u[0])}</span>
      <div class="linha-txt"><b>${esc(u[1])}</b><small>${at ? "Ativa · aparece no Atendimento" : "Desativada · não aparece no Atendimento"}</small></div>
      <button type="button" class="un-equipe livre${n ? "" : " zero"}" data-act="equipe" title="Ver a equipe da unidade" aria-label="Unidade ${esc(u[0])}: ${nPessoas(n)}. Ver a equipe">${IC_U.pessoas}<span>${nPessoas(n)}</span></button>
      <div class="linha-acoes">${interruptor("data-ativa", at, `Unidade ${u[0]} – ${u[1]} ativa`)}
        <button type="button" class="ic" data-act="editar" title="Editar unidade" aria-label="Editar a unidade ${esc(u[0])}">${ICON.lapis}</button>
        <button type="button" class="ic perigo" data-act="apagar" title="Apagar unidade" aria-label="Apagar a unidade ${esc(u[0])}">${ICON.lixo}</button></div></li>`; }).join("")}</ul>`;
}
/* Mesma janela para cadastrar e para editar */
function formUnidade(u){
  const j = abrirJanela({titulo: u ? "Editar unidade" : "Nova unidade", sub: u ? `${u[0]} – ${u[1]}` : "Cadastre uma unidade de atendimento.", classe: "jan-p", fixa: true});
  j.corpo.innerHTML = `<div class="jan-form">
    <label>Código <input id="unCod" inputmode="numeric" maxlength="2" autocomplete="off" placeholder="Ex.: 23" ${u ? "disabled" : ""}></label>
    <small class="hint campo-dica">${u ? "O código não muda: os termos já gerados usam ele." : "Os 2 primeiros dígitos do número do pedido."}</small>
    <label>Nome da unidade <input id="unNome" maxlength="60" autocomplete="off" placeholder="Ex.: Salesianos"></label>
    ${linhaChave("Unidade ativa", "Desativada, não aparece no Atendimento.", interruptor('id="unAtiva"', u ? u[2] !== false : true, "Unidade ativa"))}
    <div class="err" id="unErr" role="alert"></div>
    <div class="jan-acoes"><button type="button" class="sec" data-volta>Cancelar</button><button type="button" id="unOk" data-salvar>${u ? "Salvar alterações" : "Cadastrar unidade"}</button></div></div>`;
  if (u){ $("#unCod").value = u[0]; $("#unNome").value = u[1]; }
  $("#unCod").oninput = e => { e.target.value = digits(e.target.value).slice(0, 2); };
  $("[data-volta]", j.corpo).onclick = j.fechar;
  (u ? $("#unNome") : $("#unCod")).focus();
  const enviar = async () => {
    const c = $("#unCod").value, nome = $("#unNome").value.trim(), ativa = $("#unAtiva").checked, err = m => { $("#unErr").textContent = m; };
    if (c.length !== 2) return err("O código precisa ter 2 dígitos.");
    if (!nome) return err("Informe o nome da unidade.");
    if (!u && UNIDADES.some(x => x[0] === c)) return err("Já existe uma unidade com o código " + c + ".");
    if (u && nome === u[1] && ativa === (u[2] !== false)) return j.fechar();
    err(""); $("#unOk").disabled = true;
    if (await gravarUnidade(c, nome, ativa, u ? "Unidade salva" : "Unidade cadastrada")) j.fechar();
    else if ($("#unOk")) $("#unOk").disabled = false;
  };
  $("#unOk").onclick = enviar;
  j.corpo.onkeydown = e => { if (e.key === "Enter" && e.target.matches("input:not([type=checkbox])")) enviar(); };
}
/* Perfil da unidade: a equipe dela, em grupos por perfil. Clicar numa pessoa abre a janela do usuário. */
function abrirEquipe(un){
  const j = abrirJanela({titulo: un[1], avatar: un[0], classe: "jan-m jan-u"});
  const pintar = () => {
    if (!j.d.isConnected) return;
    const l = listaUsuarios.filter(x => x.unidade === un[0]), todas = listaUsuarios.filter(x => x.unidade === "TODAS" && x.ativo).length;
    j.subtitulo(`Unidade ${un[0]} · ${nPessoas(l.length)} · ${un[2] !== false ? "ativa" : "desativada"}`);
    j.corpo.innerHTML = (gruposUsuarios(l, false) || '<p class="vazio">Nenhum colaborador nesta unidade. A unidade de cada pessoa é escolhida na janela do usuário ou em Usuários → Gerenciar.</p>')
      + (todas ? `<p class="ua-nota">${todas === 1 ? "1 pessoa com Todas as unidades também vê" : todas + " pessoas com Todas as unidades também veem"} os links desta unidade.</p>` : "");
  };
  pintar();
  j.corpo.onclick = e => { const c = e.target.closest(".uc[data-uid]"); if (c) abrirUsuario(c.dataset.uid); };
}
async function usuariosDaUnidade(c){
  try { const s = await db.ref("usuarios").once("value"); let n = 0; s.forEach(x => { const v = x.val(); if (v && v.unidade === c && !v.substituido && !v.apagado) n++; }); return n; }
  catch(e){ return 0; }
}
function apagarUnidade(u){
  if (UNIDADES.length <= 1) return toast("Mantenha pelo menos uma unidade cadastrada.", true);
  confirmar({titulo: "Apagar unidade", sub: `${u[0]} – ${u[1]}`, botao: "Apagar unidade",
    texto: "A unidade sai da lista e do Atendimento. Os termos já gerados nela continuam guardados, e os PDFs assinados não mudam.",
    aviso: usuariosDaUnidade(u[0]).then(n => n ? `${n === 1 ? "1 usuário está" : n + " usuários estão"} nesta unidade e não ${n === 1 ? "vai" : "vão"} conseguir gerar links até ${n === 1 ? "ser movido" : "serem movidos"} para outra unidade em Usuários → Gerenciar.` : ""),
    acao: () => gravarUnidades({["config/unidades/" + u[0]]: null}, "Unidade apagada", `unidade ${u[0]} – ${u[1]} apagada`)});
}

/* ---------- Usuário (quem não é administrador geral vê só o próprio) ---------- */
function cfgMeuUsuario(){
  $("#cfgCorpo").innerHTML = `<section class="card"><h2>Meu usuário</h2>
    <div class="meu-usuario"><div><b>${esc(perfil.nome)}</b><br><small>${esc(perfil.email || "")} · ${perfil.unidade === "TODAS" ? "Todas as unidades" : esc(nomeUnidade(perfil.unidade))} · ${esc(NOME_PERFIL[perfil.perfil] || perfil.perfil)}</small></div>
    <div class="row"><a class="btn sec" href="#perfil">${ICON.user} Meu perfil e atividade</a><button class="linkbtn2" id="minhaSenha">Alterar senha</button></div></div></section>`;
  $("#minhaSenha").onclick = () => abrirTrocaSenha();
}

/* ---------- Usuários · lista, gerenciar e permissões (somente ADMIN de TODAS) ---------- */
let todosUsuarios = [], listaUsuarios = [];   // todos: inclui os apagados (e os substituídos do login antigo por usuário)
function ouvirUsuarios(desenhar){
  const ref = db.ref("usuarios");
  const cb = ref.on("value", snap => {
    const t = []; snap.forEach(c => { const v = c.val(); if (v) t.push(Object.assign({uid: c.key}, v)); });
    todosUsuarios = t;
    listaUsuarios = t.filter(u => !u.substituido && !u.apagado).sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"));
    desenhar("");
  }, e => desenhar(msgErro(e)));
  desligar.push(() => ref.off("value", cb));
}
const nomeUn = c => c === "TODAS" ? "Todas as unidades" : nomeUnidade(c);
function termosDoUsuario(u){
  if (!u.termos) return "Todos os termos";
  const l = todosModelos().filter(m => !m.removido && u.termos[familiaDe(m)]).map(m => m.curto || m.nome);
  return l.length ? l.join(" · ") : "Nenhum termo";
}
const buscaUsuario = (u, q) => !q || String(u.nome).toLowerCase().includes(q) || String(u.email || "").includes(q);

/* Status do usuário, como no Gestão TI: Ativo (verde), Senha travada (amarelo: 5 senhas erradas seguidas,
   por 30 minutos, em logins/{e-mail}/falhas/ate) e Bloqueado (vermelho: bloqueado pelo administrador,
   ativo = false). Apagado e trocado por um e-mail novo ficam como Apagado. */
let travas = {}, travasEm = {};   // uid: até quando o login está travado; uid: quando foi lido
const travaDe = u => { const t = Number(travas[u.uid]) || 0; return t > agoraServidor() ? t : 0; };
const situacaoUsuario = u => u.apagado || u.substituido ? "Apagado" : u.ativo !== true ? "Bloqueado" : travaDe(u) ? "Senha travada" : "Ativo";
const CLASSE_SITUACAO = {Ativo: "ok", "Senha travada": "bloq", Bloqueado: "desat", Apagado: "apag"};
const DICA_SITUACAO = {Ativo: "Entra no sistema", Bloqueado: "Bloqueado pelo administrador: não entra no sistema", Apagado: "Não entra no sistema"};
const pilulaSituacao = u => {
  const s = situacaoUsuario(u), dica = s === "Senha travada" ? `Senhas erradas: o login fica travado até ${fmtHora(travaDe(u))}` : DICA_SITUACAO[s];
  return `<span class="su ${CLASSE_SITUACAO[s]}" title="${esc(dica)}">${esc(s)}</span>`;
};
/* Lê o bloqueio por senhas erradas de cada usuário (cada um no máximo a cada 30 s) e chama depois() quando chega */
function lerTravas(lista, depois){
  const agora = Date.now(), l = lista.filter(u => u.email && !(agora - (travasEm[u.uid] || 0) < 30000));
  if (!l.length) return;
  l.forEach(u => { travasEm[u.uid] = agora; });
  Promise.all(l.map(u => db.ref(chaveLogin(u.email) + "/falhas/ate").once("value")
    .then(s => { travas[u.uid] = Number(s.val()) || 0; }).catch(() => {})))
    .then(() => { if (depois) depois(); });
}
/* Liberar login: o administrador apaga as senhas erradas na hora (a pessoa entra com a senha de sempre) */
async function liberarLogin(u){
  await db.ref(chaveLogin(u.email) + "/falhas").remove();
  travas[u.uid] = 0;
  auditar("USUARIO_SALVO", {}, `${u.email} · login liberado (senhas erradas apagadas)`, u.uid);
}

/* Cartões no desenho do Gestão TI: iniciais, nome, e-mail, perfil, unidade e a seta. A aba Grupos
   mostra os cartões em grupos por perfil; clicar abre a janela do usuário (abrirUsuario). */
const svgU = d => svgI(d).replace("<svg ", '<svg aria-hidden="true" ');
const IC_U = {
  seta: svgU('<path d="M9 6l6 6-6 6"/>'),
  predio: svgU('<path d="M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M10 21v-4h4v4"/>'),
  chave: svgU('<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3L20 3M16 7l3 3M18 5l2 2"/>'),
  bloq: svgU('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>'),
  desbloq: svgU('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 017.9-1"/>'),
  pessoas: svgU('<path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/>'),
  voltar: svgU('<path d="M19 12H5M12 19l-7-7 7-7"/>'),
  sobre: svgU('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M15 9h3M15 13h3M6 16h12"/>'),
  ativ: svgU('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
  raio: svgU('<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>')
};
const iniciais = s => { const p = String(s || "").trim().split(/\s+/).filter(Boolean); return p.length ? (Array.from(p[0])[0] + (p.length > 1 ? Array.from(p[p.length - 1])[0] : "")).toUpperCase() : "?"; };
const soData = t => t ? new Date(t).toLocaleDateString("pt-BR", {timeZone: TZ}) : "—";
const GRUPOS_PERFIL = [["ADMIN", "Administradores"], ["SUPERVISORA", "Supervisoras"], ["ATENDENTE", "Colaboradores"]];
const nPessoas = n => n === 0 ? "Nenhum colaborador" : n === 1 ? "1 colaborador" : n + " colaboradores";
const chipsUsuario = (u, termos = false) => { const p = esc(String(u.perfil).toLowerCase());
  return `<span class="uc-chips"><span class="uc-nivel ${p}">${esc(NOME_PERFIL[u.perfil] || u.perfil)}</span><span class="uc-chip">${IC_U.predio}${esc(nomeUn(u.unidade))}</span>${termos ? `<span class="uc-chip">${esc(termosDoUsuario(u))}</span>` : ""}${pilulaSituacao(u)}</span>`; };   // o status vem depois dos termos
function cartaoUsuario(u){
  const eu = u.uid === usuarioFb.uid, p = esc(String(u.perfil).toLowerCase());
  return `<button type="button" class="uc livre ${p}${u.ativo ? "" : " fora"}" data-uid="${esc(u.uid)}" aria-label="${esc(u.nome)}: ver acessos e ações">
    <span class="uc-av ${p}" aria-hidden="true">${esc(iniciais(u.nome))}</span>
    <span class="uc-txt"><span class="uc-nome">${esc(u.nome)}${eu ? " <small>(você)</small>" : ""}</span><span class="uc-mail">${esc(u.email)}</span>${chipsUsuario(u)}</span>${IC_U.seta}</button>`;
}
/* Um grupo por perfil. Sem busca nem filtro, mostra os 3 grupos mesmo vazios. */
function gruposUsuarios(l, mostrarVazios){
  return GRUPOS_PERFIL.map(([p, nome]) => {
    const g = l.filter(u => u.perfil === p);
    if (!g.length && !mostrarVazios) return "";
    return `<section class="ug"><h3 class="ug-t">${nome}<span class="ug-n">${g.length}</span></h3>
      ${g.length ? `<div class="uc-grade">${g.map(cartaoUsuario).join("")}</div>` : '<p class="ug-vazio">Nenhum usuário neste grupo.</p>'}</section>`;
  }).join("");
}

function cfgUsuarios(){
  $("#cfgCorpo").innerHTML = `<div class="filtros"><input id="uBusca" placeholder="Buscar por nome ou e-mail" aria-label="Buscar usuário">
      <select id="uFiltro" aria-label="Perfil"><option value="">Todos os perfis</option>${Object.entries(NOME_PERFIL).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
      <select id="uStatus" aria-label="Status"><option value="">Todos os status</option><option value="Ativo">Ativos</option><option value="Senha travada">Senha travada</option><option value="Bloqueado">Bloqueados</option></select>
      <small id="uConta"></small></div>
    <div id="uGrupos" class="ugs"><p class="vazio">Carregando…</p></div>
    <p class="hint">Clique num usuário para ver os acessos, mudar o perfil ou a unidade, enviar o link de senha nova, bloquear ou apagar. Status: <b>Ativo</b> entra no sistema; <b>Senha travada</b> errou a senha 5 vezes e espera 30 minutos (ou cria uma senha nova); <b>Bloqueado</b> foi bloqueado pelo administrador. Para cadastrar um usuário, use <a href="#configuracoes/usuario/gerenciar">Gerenciar</a>.</p>`;
  const el = $("#uGrupos");
  const desenhar = erro => {
    if (!el.isConnected) return;
    if (erro) return el.innerHTML = `<p class="vazio erro">${esc(erro)}</p>`;
    const q = $("#uBusca").value.trim().toLowerCase(), f = $("#uFiltro").value, st = $("#uStatus").value;
    const l = listaUsuarios.filter(u => buscaUsuario(u, q) && (!f || u.perfil === f) && (!st || situacaoUsuario(u) === st));
    $("#uConta").textContent = `${l.length} de ${listaUsuarios.length} usuário${listaUsuarios.length === 1 ? "" : "s"}`;
    el.innerHTML = gruposUsuarios(l, !q && !f && !st) || '<p class="vazio">Nenhum usuário nesta busca.</p>';
    lerTravas(listaUsuarios, () => desenhar(""));   // o bloqueio por senhas erradas chega depois e redesenha
  };
  ouvirUsuarios(desenhar);
  $("#uBusca").oninput = $("#uFiltro").onchange = $("#uStatus").onchange = () => desenhar("");
  el.onclick = e => { const c = e.target.closest(".uc[data-uid]"); if (c) abrirUsuario(c.dataset.uid); };
}
/* O que o usuário pode fazer: painel, unidade e as permissões do perfil (as mesmas de Permissões) */
function acessosUsuario(u){
  const todas = u.unidade === "TODAS", sim = u.ativo === true;
  // só a cor (verde ou vermelho) e o nome; o "liberado" ou "sem acesso" fica para o leitor de tela
  const est = `<span class="au-oculto">: ${sim ? "liberado" : "sem acesso"}</span>`;
  const areas = `<div class="ua">
      <div class="ua-i ${sim ? "sim" : "nao"}"><b>Painel${est}</b><span>${sim ? "Entra no sistema" : "Bloqueado: não entra no sistema"}</span></div>
      <div class="ua-i ${sim ? "sim" : "nao"}"><b>${todas ? "Todas as unidades" : "Unidade"}${est}</b><span>${esc(todas ? "Links de todas as unidades" : "Links da unidade " + nomeUn(u.unidade))}</span></div></div>`;
  if (u.perfil === "ADMIN") return areas + `<p class="ua-nota">${todas ? "Administrador de Todas as unidades tem acesso a tudo: atendimento, relatórios, usuários, termos e configurações."
    : "Administrador de uma unidade tem todas as ações de termo, só da unidade dele. Usuários, termos e configurações ficam com o administrador de Todas as unidades."}</p>`;
  // só o ícone: V verde (pode) ou X vermelho (não pode); o texto fica para o leitor de tela e na dica do mouse
  const pill = s => `<span class="ua-p ${s ? "sim" : "nao"}" title="${s ? "Pode" : "Não pode"}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="${s ? "M3.5 8.5l3 3 6-7" : "M4.5 4.5l7 7M11.5 4.5l-7 7"}"/></svg><span class="au-oculto">${s ? "Pode" : "Não pode"}</span></span>`;
  return areas + `<div class="ua-gs">${PERMISSOES.map(g => `<div class="ua-g"><b>${esc(g.grupo)}</b><ul>${g.itens.map(([k, rot]) => `<li><span>${esc(rot)}</span>${pill(permPerfil(u.perfil, k))}</li>`).join("")}</ul></div>`).join("")}
      <div class="ua-g"><b>Termos que pode gerar</b><p>${esc(termosDoUsuario(u))}</p></div></div>
    <p class="ua-nota">As permissões vêm do perfil ${esc(NOME_PERFIL[u.perfil] || u.perfil)} e valem para todos com esse perfil: mude em <a href="#configuracoes/usuario/permissoes">Permissões</a>. Os termos são escolhidos por pessoa, em “Editar acesso e termos”.</p>`;
}
/* Janela do usuário (como no Gestão TI): perfil, unidade, cadastro, acessos e as ações.
   Perfil e unidade salvam ao escolher. Ninguém muda o próprio usuário (as regras também não deixam):
   na própria janela fica só "Alterar senha". Senha de outra pessoa: o link vai para o e-mail dela. */
/* noPerfil: aberta pelo botão "Acessos e ações" do perfil; aí "Ver perfil e atividade" só fecha a janela */
function abrirUsuario(uid, noPerfil = false){
  let u = listaUsuarios.find(x => x.uid === uid); if (!u) return;
  const eu = u.uid === usuarioFb.uid;
  const j = abrirJanela({id: "janUsuario", titulo: u.nome + (eu ? " (você)" : ""), avatar: iniciais(u.nome), classe: "jan-m jan-u jan-usr"});
  let desde = u.criadoEm || 0;
  if (!desde) db.ref("cadastros/" + uid + "/em").once("value").then(s => { desde = s.val() || 0; const d = $("#udDesde", j.corpo); if (d) d.textContent = soData(desde); }).catch(() => {});
  const aviso = t => { const s = $("#udOk", j.corpo); if (!s) return; s.textContent = t; clearTimeout(s._t); s._t = setTimeout(() => { s.textContent = ""; }, 4000); };
  const gravar = muda => db.ref("usuarios/" + uid).update(muda);
  const depois = (muda, ok, detalhe) => { Object.assign(u, muda); auditar("USUARIO_SALVO", {}, `${u.email} · ${detalhe}`, uid); pintar(); aviso("✓ " + ok); toast(ok + ": " + u.nome); };
  // o bloqueio por senhas erradas fica no registro do login: lê na hora para o status certo
  db.ref(chaveLogin(u.email) + "/falhas/ate").once("value").then(s => { travas[uid] = Number(s.val()) || 0; pintar(); }).catch(() => {});
  const salvar = async (muda, ok, detalhe) => {
    try { await comCarga("Salvando…", () => gravar(muda)); depois(muda, ok, detalhe); }
    catch(e){ toast("Não foi possível salvar: " + msgErro(e), true); pintar(); }
  };
  function pintar(){
    if (!j.d.isConnected) return;
    const p = esc(String(u.perfil).toLowerCase()), faltaUn = u.unidade !== "TODAS" && !UNIDADES.some(x => x[0] === u.unidade);
    j.subtitulo(`${u.email} · ${NOME_PERFIL[u.perfil] || u.perfil} · ${situacaoUsuario(u)}`);
    const travado = !!travaDe(u);
    const perf = eu ? `<span class="uc-nivel ${p}">${esc(NOME_PERFIL[u.perfil] || u.perfil)}</span>`
      : `<select id="udPerf" aria-label="Perfil de ${esc(u.nome)}">${Object.entries(NOME_PERFIL).map(([k, v]) => `<option value="${k}"${k === u.perfil ? " selected" : ""}>${v}</option>`).join("")}</select>`;
    const un = eu ? `<b>${esc(nomeUn(u.unidade))}</b>`
      : `<select id="udUn" aria-label="Unidade de ${esc(u.nome)}"><option value="TODAS"${u.unidade === "TODAS" ? " selected" : ""}>Todas as unidades</option>${UNIDADES.map(x => `<option value="${esc(x[0])}"${x[0] === u.unidade ? " selected" : ""}>${esc(x[0])} – ${esc(x[1])}</option>`).join("")}${faltaUn ? `<option value="${esc(u.unidade)}" selected>${esc(u.unidade)} (unidade apagada)</option>` : ""}</select>`;
    j.corpo.innerHTML = `<div class="ud">
        <div class="ud-c"><span>Perfil</span>${perf}</div>
        <div class="ud-c"><span>Unidade</span>${un}</div>
        <div class="ud-c"><span>Status</span><b id="udStatus">${pilulaSituacao(u)}</b></div>
        <div class="ud-c"><span>Cadastro</span><b id="udDesde">${esc(soData(desde))}</b></div>
        <div class="ud-c"><span>Atividade</span><a class="ud-link" id="udPerfil" href="#configuracoes/usuario/perfil/${encodeURIComponent(u.uid)}">Ver perfil e atividade</a></div></div>
      <section class="ud-sec"><div class="ud-sec-cab"><h3>Acessos</h3>${eu ? "" : `<button type="button" class="sec" id="udEditar">${ICON.lapis} Editar acesso e termos</button>`}</div>${acessosUsuario(u)}</section>
      <div class="ud-pe"><span class="ud-ok" id="udOk" role="status"></span><div class="ud-bts">
        <button type="button" class="sec" id="uSenha" title="${eu ? "Troque a sua senha informando a senha atual" : "Manda para o e-mail da pessoa o link para criar uma senha nova (vale 1 hora)"}">${IC_U.chave} ${eu ? "Alterar senha" : "Redefinir senha"}</button>
        ${eu ? "" : `${travado ? `<button type="button" class="sec" id="udDestrava" title="Apaga as senhas erradas: a pessoa entra na hora com a senha de sempre">${IC_U.desbloq} Liberar login</button>` : ""}
          <button type="button" class="sec${u.ativo ? " bloq" : ""}" id="udBloq">${u.ativo ? IC_U.bloq + " Bloquear" : IC_U.desbloq + " Desbloquear"}</button>
          <button type="button" class="sec perigo" id="udApagar">${ICON.lixo} Apagar</button>`}</div></div>`;
    if (noPerfil) $("#udPerfil", j.corpo).onclick = e => { e.preventDefault(); j.fechar(); };
    $("#uSenha", j.corpo).onclick = async () => {
      if (eu){ j.fechar(); return abrirTrocaSenha(); }
      const b = $("#uSenha", j.corpo); if (b.disabled) return;
      b.disabled = true;
      try {
        await comCarga("Enviando o link…", () => enviarLinkSenha(u.email));
        auditar("USUARIO_SALVO", {}, "link de senha nova enviado: " + u.email, uid);
        aviso("✓ link enviado"); toast("Link de senha nova enviado para " + u.email);
      } catch(e){ toast("Não foi possível enviar o link: " + erroAuth(e), true); }
      if (b.isConnected) b.disabled = false;
    };
    if (eu) return;
    $("#udEditar", j.corpo).onclick = () => { j.fechar(); formUsuario(u); };
    $("#udApagar", j.corpo).onclick = () => apagarUsuario(u, j.fechar);
    $("#udUn", j.corpo).onchange = e => { const v = e.target.value; salvar({unidade: v}, "Unidade salva", `unidade: ${nomeUn(u.unidade)} → ${nomeUn(v)}`); };
    $("#udPerf", j.corpo).onchange = e => {
      const novo = e.target.value, antes = u.perfil; if (novo === antes) return;
      const detalhe = `perfil: ${NOME_PERFIL[antes] || antes} → ${NOME_PERFIL[novo] || novo}`;
      if (novo !== "ADMIN" && antes !== "ADMIN") return salvar({perfil: novo}, "Perfil salvo", detalhe);
      e.target.value = antes;   // dar ou tirar o perfil Administrador pede confirmação
      confirmar({titulo: novo === "ADMIN" ? "Dar o perfil Administrador" : "Tirar o perfil Administrador", sub: `${u.nome} · ${u.email}`, icone: ICON.user, classeOk: "",
        botao: novo === "ADMIN" ? "Dar o perfil Administrador" : "Tirar o perfil Administrador",
        texto: novo === "ADMIN" ? (u.unidade === "TODAS" ? "Com Todas as unidades, a pessoa passa a poder tudo, inclusive cuidar de usuários, termos e configurações." : "A pessoa passa a ter todas as ações de termo da unidade dela.")
          : `A pessoa passa a ter só o que o perfil ${NOME_PERFIL[novo]} permite em Permissões.`,
        acao: async () => { await gravar({perfil: novo}); depois({perfil: novo}, "Perfil salvo", detalhe); return true; }});
    };
    $("#udBloq", j.corpo).onclick = () => {
      if (!u.ativo) return salvar({ativo: true}, "Usuário desbloqueado", "desbloqueado");
      confirmar({titulo: "Bloquear usuário", sub: `${u.nome} · ${u.email}`, icone: IC_U.bloq, botao: "Bloquear",
        texto: "A pessoa perde o acesso ao painel na hora, até ser desbloqueada. O cadastro e o que ela fez continuam guardados.",
        acao: async () => { await gravar({ativo: false}); depois({ativo: false}, "Usuário bloqueado", "bloqueado"); return true; }});
    };
    const bd = $("#udDestrava", j.corpo);
    if (bd) bd.onclick = async () => {
      if (bd.disabled) return; bd.disabled = true;
      try { await comCarga("Liberando o login…", () => liberarLogin(u)); pintar(); aviso("✓ login liberado"); toast("Login liberado: " + u.nome); }
      catch(e){ toast("Não foi possível liberar o login: " + msgErro(e), true); if (bd.isConnected) bd.disabled = false; }
    };
  }
  pintar();
}

/* Pedidos de cadastro feitos na tela de login */
function desenharPedidos(){
  const sec = $("#cadPend"); if (!sec) return;
  const l = pedidosCadastro; sec.hidden = !l.length;
  $("#cadN").textContent = l.length === 1 ? "1 aguardando" : l.length + " aguardando";
  $("#cadLista").innerHTML = l.map(c => `<li class="linha" data-cuid="${esc(c.uid)}">
      <span class="uc-av" aria-hidden="true">${esc(iniciais(c.nome))}</span>
      <div class="linha-txt"><b>${esc(c.nome)}</b><small>${esc(c.email)} · ${esc(nomeUn(c.unidade))}${c.em ? " · pediu em " + esc(fmt(c.em)) : ""}</small></div>
      <div class="linha-acoes"><button type="button" class="sec perigo" data-act="recusar" aria-label="Recusar o cadastro de ${esc(c.nome)}">${ICON.x} Recusar</button>
        <button type="button" data-act="autorizar" aria-label="Autorizar o cadastro de ${esc(c.nome)}">${ICON.ok} Autorizar</button></div></li>`).join("");
}
function recusarPedido(c){
  confirmar({titulo: "Recusar cadastro", sub: `${c.nome} · ${c.email}`, botao: "Recusar cadastro", icone: ICON.x,
    texto: "A pessoa não terá acesso ao painel. Se ela precisar do acesso depois, cadastre-a em Novo usuário com o mesmo e-mail.",
    acao: async () => {
      const chave = chaveLogin(c.email), l = (await db.ref(chave).once("value")).val();
      const up = {["cadastros/" + c.uid + "/situacao"]: "RECUSADO", ["cadastros/" + c.uid + "/decisao"]: {em: TS(), por: perfil.nome, uid: usuarioFb.uid}};
      if (l && l.uid === c.uid) up[chave] = null;   // com o cadastro recusado, a conta não entra no painel (o login avisa)
      await db.ref().update(up);
      auditar("USUARIO_SALVO", {}, `cadastro recusado: ${c.email} · ${c.nome}`, c.uid); toast("Cadastro de " + c.nome + " recusado"); return true;
    }});
}

function cfgGerenciar(){
  $("#cfgCorpo").innerHTML = `<section class="card cad-pend" id="cadPend" hidden><div class="lh"><h2>Pedidos de cadastro</h2><span class="st pend" id="cadN"></span></div>
      <p class="hint">Pessoas que se cadastraram na tela de login. Autorize para liberar o acesso, escolhendo a unidade, o perfil e os termos, ou recuse.</p>
      <ul class="linhas" id="cadLista"></ul></section>
    <section class="card"><div class="lh"><h2>Gerenciar usuários</h2><button type="button" id="uNovo">${ICON.mais} Novo usuário</button></div>
    <p class="hint">Crie, edite ou apague usuários. Em editar você escolhe a unidade, o perfil, se o usuário fica ativo e quais termos a pessoa pode gerar. Nome e e-mail mudam no perfil da pessoa. Clique no nome para ver os acessos e as ações.</p>
    <div class="filtros"><input id="uBusca" placeholder="Buscar por nome ou e-mail" aria-label="Buscar usuário"></div>
    <div id="uTabela"><p class="vazio">Carregando…</p></div></section>`;
  const el = $("#uTabela");
  const desenhar = erro => {
    if (!el.isConnected) return;
    if (erro) return el.innerHTML = `<p class="vazio erro">${esc(erro)}</p>`;
    const q = $("#uBusca").value.trim().toLowerCase(), l = listaUsuarios.filter(u => buscaUsuario(u, q));
    // Lista simples, só os usuários (em ordem de nome): editar e apagar em cada linha; clicar no nome abre a janela do usuário
    el.innerHTML = !l.length ? '<p class="vazio">Nenhum usuário.</p>' : `<ul class="linhas ul-lista">${l.map(u => {
      const eu = u.uid === usuarioFb.uid, p = esc(String(u.perfil).toLowerCase()), trava = eu ? ' disabled title="Você não pode alterar nem apagar o próprio usuário. Peça a outro administrador."' : "";
      return `<li class="linha${u.ativo ? "" : " fora"}" data-uid="${esc(u.uid)}">
        <span class="uc-av ${p}" aria-hidden="true">${esc(iniciais(u.nome))}</span>
        <button type="button" class="linha-txt ul-abre livre" data-act="ver" aria-label="${esc(u.nome)}: ver acessos e ações"><b>${esc(u.nome)}${eu ? " <small>(você)</small>" : ""}</b><small class="u-email">${esc(u.email)}</small>${chipsUsuario(u, true)}</button>
        <div class="linha-acoes"><button type="button" class="ic" data-act="editar" aria-label="Editar ${esc(u.nome)}"${trava || ' title="Editar usuário"'}>${ICON.lapis}</button>
          <button type="button" class="ic perigo" data-act="apagar" aria-label="Apagar ${esc(u.nome)}"${trava || ' title="Apagar usuário"'}>${ICON.lixo}</button></div></li>`; }).join("")}</ul>`;
    lerTravas(listaUsuarios, () => desenhar(""));   // o status Senha travada (senhas erradas) chega depois e redesenha
  };
  ouvirUsuarios(desenhar);
  $("#uBusca").oninput = () => desenhar("");
  $("#uNovo").onclick = () => formUsuario(null);
  desenharPedidos();
  $("#cadLista").onclick = e => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const c = pedidosCadastro.find(x => x.uid === b.closest("[data-cuid]").dataset.cuid); if (!c) return;
    if (b.dataset.act === "autorizar") formUsuario(null, c); else recusarPedido(c);
  };
  el.onclick = e => {
    const b = e.target.closest("[data-act]"); if (!b || b.disabled) return;
    const u = listaUsuarios.find(x => x.uid === b.closest("[data-uid]").dataset.uid); if (!u) return;
    if (b.dataset.act === "ver") abrirUsuario(u.uid); else if (b.dataset.act === "editar") formUsuario(u); else apagarUsuario(u);
  };
}
const DESC_PERFIL = {
  ADMIN: "Acesso total. Com Todas as unidades, também cuida de usuários, termos e configurações.",
  SUPERVISORA: "Acompanha a unidade: atendimento, rastreio, Dashboard e relatórios, conforme as permissões.",
  ATENDENTE: "Gera e acompanha os links no balcão, conforme as permissões."
};
function dicaPerfil(p){
  if (p === "ADMIN") return DESC_PERFIL.ADMIN;
  const l = PERMISSOES.flatMap(g => g.itens).filter(([k]) => permPerfil(p, k)).map(x => x[1].toLowerCase());
  return l.length ? "Pode: " + l.join(", ") + ". Ajuste em Permissões." : "Sem nenhuma permissão. Ajuste em Permissões.";
}
/* Mesma janela para cadastrar, editar e autorizar um pedido de cadastro (pedido: a pessoa já informou
   o e-mail e criou a senha). Novo usuário: o sistema manda para o e-mail o link para a pessoa criar a
   senha. Termos: sem a lista, pode gerar todos (inclusive os novos). */
function formUsuario(u, pedido = null){
  const novo = !u && !pedido;
  const j = abrirJanela({titulo: pedido ? "Autorizar cadastro" : novo ? "Novo usuário" : "Editar usuário", classe: "jan-m", fixa: true,
    sub: pedido ? `${pedido.nome} · ${pedido.email}` : novo ? "Cadastre quem vai acessar o painel." : `${u.nome} · ${u.email}`, topo: pedido ? '<span class="st pend">Aguardando</span>' : ""});
  const un = pedido ? pedido.unidade : novo ? "TODAS" : u.unidade, faltaUn = un !== "TODAS" && !UNIDADES.some(x => x[0] === un);
  const optsUn = `<option value="TODAS">Todas as unidades</option>` + UNIDADES.map(x => `<option value="${esc(x[0])}">${esc(x[0])} – ${esc(x[1])}</option>`).join("") + (faltaUn ? `<option value="${esc(un)}">${esc(un)} (unidade apagada)</option>` : "");
  const modelos = todosModelos().filter(m => !m.removido);
  // Editar: só unidade, perfil, ativo e termos; o nome muda no perfil da pessoa e o e-mail não muda (como no Gestão TI)
  const dados = u && !pedido ? `<p class="hint fu-perfil">O nome muda no perfil da pessoa (<a href="#configuracoes/usuario/perfil/${esc(encodeURIComponent(u.uid))}" id="fuPerfil">abrir o perfil de ${esc(u.nome)}</a>). O e-mail de acesso não pode ser trocado.</p>`
    : `<label>Nome <input id="fuNome" maxlength="80" autocomplete="off" placeholder="Ex.: Maria – Recepção Salesianos"></label>
      <label>E-mail <input id="fuEmail" type="email" maxlength="120" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="email" placeholder="Ex.: maria.souza@gmail.com" ${novo ? "" : "disabled"}></label>
      <small class="hint campo-dica">${pedido ? "Informado pela pessoa no cadastro. Ela entra com ele e com a senha que criou, depois de confirmar o e-mail pelo link que recebeu."
        : "A pessoa recebe neste e-mail o link para criar a própria senha. Depois é só entrar com o e-mail e essa senha."}</small>`;
  j.corpo.innerHTML = `<div class="jan-form">${secaoJanela(ICON.user, u && !pedido ? "Acesso" : "Dados de acesso", `
      ${dados}
      <div class="grid2"><label>Unidade <select id="fuUn">${optsUn}</select></label>
        <label>Perfil <select id="fuPerf">${Object.entries(NOME_PERFIL).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label></div>
      <p class="hint" id="fuPerfDica"></p>
      ${pedido ? "" : linhaChave("Usuário ativo", "Desligado, a pessoa fica Bloqueada e não consegue entrar no painel.", interruptor('id="fuAtivo"', novo || u.ativo === true, "Usuário ativo"))}`)}
    ${secaoJanela(ICON.file, "Termos que pode gerar", `
      ${linhaChave("Todos os termos", "Inclui os termos que forem cadastrados depois.", interruptor('id="fuTodos"', !u || !u.termos, "Todos os termos"))}
      <ul class="fu-termos" id="fuTermos">${modelos.map(m => `<li><label class="chk"><input type="checkbox" value="${esc(familiaDe(m))}" ${u && u.termos && u.termos[familiaDe(m)] ? "checked" : ""}><span>${esc(m.nome)}${m.ativo ? "" : " <small>(inativo)</small>"}</span></label></li>`).join("") || '<li class="vazio">Nenhum termo cadastrado.</li>'}</ul>`)}
    <div class="err" id="fuErr" role="alert"></div>
    <div class="jan-acoes"><button type="button" class="sec" data-volta>Cancelar</button><button type="button" id="fuOk" data-salvar>${pedido ? ICON.ok + " Autorizar acesso" : novo ? "Cadastrar usuário" : "Salvar alterações"}</button></div></div>`;
  const quem = pedido || u, editar = !!u && !pedido;
  if (!editar){ $("#fuNome").value = quem ? quem.nome : ""; $("#fuEmail").value = quem ? quem.email : ""; }
  else $("#fuPerfil").onclick = () => j.fechar();   // o link abre o perfil, onde mudam nome e e-mail
  $("#fuUn").value = un; $("#fuPerf").value = u ? u.perfil : "ATENDENTE";
  const dica = () => { $("#fuPerfDica").textContent = dicaPerfil($("#fuPerf").value); }, todos = () => { $("#fuTermos").hidden = $("#fuTodos").checked; };
  dica(); todos();
  $("#fuPerf").onchange = dica; $("#fuTodos").onchange = todos;
  $("[data-volta]", j.corpo).onclick = j.fechar;
  (editar ? $("#fuUn") : $("#fuNome")).focus();
  $("#fuOk").onclick = async () => {
    const err = m => { $("#fuErr").textContent = m; }, b = $("#fuOk"), rotulo = b.innerHTML;
    const nome = editar ? u.nome : $("#fuNome").value.trim().slice(0, 80), unidade = $("#fuUn").value, perf = $("#fuPerf").value, ativo = pedido ? true : $("#fuAtivo").checked;
    if (!nome) return err("Informe o nome.");
    let termos = null;
    if (!$("#fuTodos").checked){
      const l = [...j.corpo.querySelectorAll("#fuTermos input:checked")].map(x => x.value);
      if (!l.length) return err("Escolha pelo menos um termo ou ligue “Todos os termos”.");
      termos = Object.fromEntries(l.map(k => [k, true]));
    }
    const resumo = `${unidade} · ${perf} · ${ativo ? "ativo" : "bloqueado"} · termos: ${termos ? Object.keys(termos).join(", ") : "todos"}`;
    if (pedido){   // a conta já existe: cria o registro do usuário e fecha o pedido, numa gravação só
      err(""); b.disabled = true; b.textContent = "Autorizando…"; mostrarCarga("Autorizando o acesso…");
      try {
        const chave = chaveLogin(pedido.email), l = (await db.ref(chave).once("value")).val();
        if (l && l.uid !== pedido.uid){ err("Este e-mail já está em uso por outro usuário. Recuse este pedido."); b.disabled = false; b.innerHTML = rotulo; return; }
        const reg = {nome, email: pedido.email, unidade, perfil: perf, ativo: true, criadoEm: TS()}; if (termos) reg.termos = termos;
        const up = {["usuarios/" + pedido.uid]: reg, ["cadastros/" + pedido.uid + "/situacao"]: "APROVADO", ["cadastros/" + pedido.uid + "/decisao"]: {em: TS(), por: perfil.nome, uid: usuarioFb.uid}};
        if (!l) up[chave] = {email: pedido.email, uid: pedido.uid};
        await db.ref().update(up);
        auditar("USUARIO_SALVO", {}, `cadastro autorizado: ${pedido.email} · ${resumo}`, pedido.uid);
        toast("Acesso de " + pedido.nome + " liberado"); j.fechar();
      } catch(e){ err("Não foi possível autorizar: " + msgErro(e)); b.disabled = false; b.innerHTML = rotulo; }
      finally { fimCarga(); }
      return;
    }
    if (novo){
      const email = normEmail($("#fuEmail").value);
      if (!emailValido(email)) return err(MSG_EMAIL);
      err(""); b.disabled = true; b.textContent = "Cadastrando…"; mostrarCarga("Cadastrando o usuário…");
      try {
        if (listaUsuarios.some(x => normEmail(x.email) === email)) throw {code: "auth/email-already-in-use"};
        if (pedidosCadastro.some(x => normEmail(x.email) === email)) throw {pedido: true};
        let uid, reativado = false;
        try { uid = await criarContaAuth(email, nome); }
        catch(e){
          if (!/email-already-in-use/.test(e && e.code || "")) throw e;
          uid = await contaAntiga(email); reativado = true;   // usuário apagado ou cadastro recusado: reaproveita a conta
          if (!uid) throw {orfa: true};
        }
        const reg = {nome, email, unidade, perfil: perf, ativo, criadoEm: TS()}; if (termos) reg.termos = termos;
        await db.ref().update({["usuarios/" + uid]: reg, [chaveLogin(email)]: {email, uid}});
        auditar("USUARIO_SALVO", {}, `${reativado ? "cadastrado de novo" : "novo"}: ${email} · ${resumo}`, uid);
        let enviado = true;
        try { await enviarLinkSenha(email); } catch(e){ enviado = false; }
        toast(enviado ? `Usuário cadastrado. Enviamos para ${email} o link para criar a senha.` : "Usuário cadastrado, mas o e-mail não foi enviado. Abra o usuário na lista e use “Redefinir senha”.", !enviado);
        j.fechar();
      } catch(e){
        err(e && e.pedido ? "Esta pessoa já pediu cadastro com este e-mail. Autorize o pedido em Pedidos de cadastro, no alto desta página."
          : e && e.orfa ? "Este e-mail já tem uma conta no Firebase, mas sem usuário no sistema. Peça à equipe de TI para apagar a conta em Firebase → Authentication e cadastre de novo."
          : /email-already-in-use/.test(e && e.code || "") ? "Já existe um usuário com este e-mail." : erroAuth(e));
        b.disabled = false; b.innerHTML = rotulo;
      } finally { fimCarga(); }
      return;
    }
    err(""); b.disabled = true; b.textContent = "Salvando…"; mostrarCarga("Salvando o usuário…");
    try {
      await db.ref("usuarios/" + u.uid).update({unidade, perfil: perf, ativo, termos});   // o nome fica como está (muda no perfil)
      auditar("USUARIO_SALVO", {}, `${u.email} · ${resumo}`, u.uid);
      toast("Usuário " + u.nome + " atualizado"); j.fechar();
    } catch(e){ err("Não foi possível salvar: " + msgErro(e)); b.disabled = false; b.textContent = rotulo; }
    finally { fimCarga(); }
  };
}
/* Apagar: a conta perde o acesso e sai da lista; o registro fica (o histórico aponta para ele).
   Para dar o acesso de novo, basta cadastrar o mesmo e-mail em Novo usuário. */
function apagarUsuario(u, depois){
  confirmar({titulo: "Apagar usuário", sub: `${u.nome} · ${u.email}`, botao: "Apagar usuário",
    texto: "A pessoa perde o acesso ao painel na hora e sai da lista. O que ela fez continua no histórico. Para dar o acesso de novo, cadastre o mesmo e-mail em Novo usuário.",
    acao: async () => {
      // o telefone e o "Sobre" (opcionais) saem junto; nome e e-mail ficam para identificar o autor do que já foi registrado
      await db.ref().update({["usuarios/" + u.uid + "/ativo"]: false, ["usuarios/" + u.uid + "/apagado"]: true,
        ["usuarios/" + u.uid + "/tel"]: null, ["usuarios/" + u.uid + "/sobre"]: null, [chaveLogin(u.email)]: null});
      auditar("USUARIO_SALVO", {}, "apagado: " + u.email, u.uid); toast("Usuário " + u.nome + " apagado");
      if (depois) depois();   // fecha a janela do usuário, se ela estava aberta
      return true;
    }});
}
/* ---------- Perfil e atividade ----------
   #perfil: o próprio perfil, para qualquer usuário (clicar na bolinha da barra lateral).
   #configuracoes/usuario/perfil/{uid}: o administrador geral vendo o perfil de outra pessoa.
   Como no Gestão TI: cartão com a pessoa e, na lateral, Sobre, Atividade e a senha.
   Sobre: clicar num dado abre a edição e "Salvar alterações" grava tudo de uma vez. A própria pessoa
   muda o nome, o telefone e o texto "Sobre" (os dois opcionais); as regras não deixam mudar mais nada.
   O telefone e o "Sobre" só a própria pessoa preenche. O administrador geral muda nome, unidade,
   perfil, status e termos de outra pessoa (perfil e unidade também na janela do usuário e no Editar;
   ninguém muda o próprio). Como no Gestão TI, o e-mail de acesso não muda (nem pela pessoa, nem pelo
   administrador). Trocar de aba abre a tela de carregamento leve. Atividade: os números da pessoa em 2x2.
   Ao lado, o histórico: "Todas as atividades" para o administrador geral (o único que as regras deixam
   ler os registros de todos), com filtro por pessoa e por evento; "Minhas atividades" para os outros.
   Os registros da pessoa juntam os do acesso antigo, quando o e-mail foi trocado (anteriores). */
const LOTE_ATIVIDADE = 500, PAGINA_ATIVIDADE = 50;
const IC_ENTRAR = svgU('<path d="M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4M10 17l5-5-5-5M15 12H3"/>');
/* Cor e ícone de cada evento na Atividade */
const TOM_EVENTO = {
  LOGIN: ["ok", IC_ENTRAR], SAIU: ["neutro", ICON.sair], SENHA_ALTERADA: ["alerta", IC_U.chave],
  LINK_GERADO: ["azul", ICON.link], MENSAGEM_COPIADA: ["azul", ICON.copy], LINK_CANCELADO: ["perigo", ICON.x],
  PDF_BAIXADO: ["azul", ICON.dl], PLANILHA_BAIXADA: ["azul", ICON.dl],
  USUARIO_SALVO: ["navy", ICON.user], CONFIG_SALVA: ["navy", ICON.config], TERMO_SALVO: ["navy", ICON.file],
  LINK_ABERTO: ["neutro", ICON.olho], ASSINADO: ["ok", ICON.ok]
};
const rotuloDia = t => {
  const d = new Date(t).toLocaleDateString("en-CA", {timeZone: TZ}), h = hojeISO();
  if (d === h) return "Hoje";
  if (d === somaDias(h, -1)) return "Ontem";
  const s = new Date(t).toLocaleDateString("pt-BR", {timeZone: TZ, weekday: "long", day: "2-digit", month: "long", year: "numeric"});
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const chavesTermos = t => t ? Object.keys(t).filter(k => t[k] === true).sort().join(",") : "*";
const CAMPOS_PERFIL = [["nome", "Nome"], ["email", "E-mail"], ["tel", "Telefone"], ["sobre", "Sobre"], ["unidade", "Unidade"], ["perfil", "Perfil"], ["ativo", "Status"], ["termos", "Termos que pode gerar"]];
// o que a própria pessoa muda no perfil (o telefone e o "Sobre" são opcionais; o e-mail não muda)
const EDITA_PROPRIO = ["nome", "tel", "sobre"];
// o que o administrador geral muda no perfil de outra pessoa (perfil e unidade também mudam em Configurações → Usuários; ninguém muda o próprio)
const EDITA_NO_PERFIL = ["nome", "unidade", "perfil", "ativo", "termos"];
// telefone: só números, espaço, ponto, ( ), + e -, como nas regras do banco
const TEL_OK = /^[0-9()+. -]{6,30}$/;
// o uid da pessoa e os dos acessos antigos dela (antes de trocar o e-mail)
const uidsDaPessoa = x => [x.uid].concat(Object.keys(x.anteriores || {}).filter(a => a !== x.uid));

function telaPerfilUsuario(uid, proprio = false){
  const eu = uid === usuarioFb.uid, admin = ehAdminGeral();
  let aba = "sobre", u = null, carregou = false, erroU = "", desde = null;
  // os registros da pessoa: os números da Atividade e, para quem não é administrador geral, o histórico ao lado
  let evs = null, erroEv = "", limite = LOTE_ATIVIDADE, acabou = false, lendo = false;
  // o histórico ao lado: Todas as atividades (administrador geral, já filtrado pela pessoa no perfil de outra) ou Minhas atividades
  let gEvs = null, gErro = "", gLimite = LOTE_ATIVIDADE, gAcabou = false, gLendo = false;
  let gMostrar = PAGINA_ATIVIDADE, gEv = "", gQuem = admin && !eu ? uid : "", gFoco = "";
  const abertos = new Set();   // dados abertos para editar, à espera de "Salvar alterações"
  $("#conteudo").innerHTML = (proprio
    ? `<div class="cfg-top pp-top"><div><h1 id="ppTit">Meu perfil</h1><p>Seus dados de acesso e tudo o que você fez no sistema</p></div></div>`
    : `<div class="cfg-top pp-top"><a class="pp-volta" href="#configuracoes/usuario/lista" title="Voltar para Grupos" aria-label="Voltar para Grupos">${IC_U.voltar}</a>
      <div><h1 id="ppTit">Perfil</h1><p>Perfil e atividade do usuário</p></div></div>`)
    + `<div class="cfg"><div class="pp" id="ppCorpo"><p class="vazio">Carregando…</p></div></div>`;
  const el = $("#ppCorpo");
  const morto = () => !!(u.apagado || u.substituido);
  const podeEditar = c => !!u && !morto() && (eu ? EDITA_PROPRIO.includes(c) : admin && EDITA_NO_PERFIL.includes(c));
  const podeSenha = () => !!u && !morto() && (eu || admin);
  const valor = c => c === "nome" ? u.nome : c === "email" ? u.email : c === "tel" ? u.tel || "" : c === "sobre" ? u.sobre || "" : c === "unidade" ? nomeUn(u.unidade)
    : c === "perfil" ? (NOME_PERFIL[u.perfil] || u.perfil) : c === "ativo" ? situacaoUsuario(u) : termosDoUsuario(u);

  /* ----- Sobre ----- */
  const linha = (c, rot) => {
    // o status vai com a cor; o telefone e o "Sobre" em branco aparecem como "Não informado"
    const v = valor(c), vazio = !v && (c === "tel" || c === "sobre");
    const mostra = c === "ativo" ? pilulaSituacao(u) : vazio ? '<span class="pp-vazio">Não informado</span>' : c === "sobre" ? `<span class="pp-multi">${esc(v)}</span>` : esc(v);
    let dd = podeEditar(c) ? `<button type="button" class="pp-valor livre" data-campo="${c}" title="Clique para editar" aria-label="${esc(rot)}: ${esc(v || "não informado")}. Clique para editar"><span>${mostra}</span>${ICON.lapis}</button>` : mostra;
    if (c === "ativo" && admin && !eu && !morto() && travaDe(u)) dd += `<button type="button" class="sec pp-destrava" data-destrava title="Apaga as senhas erradas: a pessoa entra na hora com a senha de sempre">${IC_U.desbloq} Liberar login</button>`;
    return `<div class="pp-linha" id="ppL-${c}"><dt>${rot}</dt><dd>${dd}</dd></div>`;
  };
  const caixaSobre = () => {
    const atual = u.substituidoPor && admin ? ` <a href="#configuracoes/usuario/perfil/${esc(encodeURIComponent(u.substituidoPor))}">Abrir o perfil atual</a>.` : "";
    const txt = u.substituido ? "Este acesso foi trocado por um e-mail novo e ficou só para consulta." + atual
      : morto() ? "Usuário apagado: os dados ficam só para consulta."
      : eu ? `Clique no seu nome, no telefone ou no “Sobre” para editar e depois em “Salvar alterações”. O e-mail de acesso não pode ser trocado. Unidade, perfil, status e termos só ${admin ? "outro administrador" : "o administrador"} muda.`
      : "Clique no nome, na unidade, no perfil, no status ou nos termos para editar e depois em “Salvar alterações”. O e-mail de acesso não pode ser trocado, e o telefone e o “Sobre” só a própria pessoa preenche.";
    const senha = podeSenha() ? `<button type="button" class="sec pp-senha" data-senha>${IC_U.chave} ${eu ? "Alterar senha" : "Redefinir senha"}</button>
      <small>${eu ? "Informe a senha atual e a nova." : "Envia para o e-mail da pessoa o link para criar uma senha nova (vale 1 hora)."}</small>` : "—";
    return `<h2 class="pp-h2">Sobre</h2><p class="pp-txt">${txt}</p>
      <dl class="pp-dados">${CAMPOS_PERFIL.map(([c, r]) => linha(c, r)).join("")}
        <div class="pp-linha"><dt>Cadastro</dt><dd>${esc(desde ? fmt(desde) : "—")}</dd></div>
        <div class="pp-linha pp-l-senha"><dt>Senha</dt><dd>${senha}</dd></div></dl>
      <div class="pp-salvar" id="ppSalvar" hidden><span>${ICON.alert} Alterações não salvas</span>
        <div class="pp-salvar-bts"><button type="button" class="sec" id="ppDesc">Descartar</button><button type="button" id="ppOk">${ICON.ok} Salvar alterações</button></div></div>
      <div class="err" id="ppErr" role="alert"></div>`;
  };
  const editor = c => {
    if (c === "nome") return `<input id="ppE-nome" maxlength="80" autocomplete="off" aria-label="Nome" value="${esc(u.nome)}">`;
    if (c === "tel") return `<input id="ppE-tel" type="tel" maxlength="30" autocomplete="off" inputmode="tel" aria-label="Telefone" placeholder="Ex.: (88) 98765-4321" value="${esc(u.tel || "")}">`;
    if (c === "sobre") return `<textarea id="ppE-sobre" maxlength="500" rows="3" aria-label="Sobre" placeholder="Ex.: o que você faz na unidade, seus horários, como falar com você">${esc(u.sobre || "")}</textarea>`;
    if (c === "ativo") return `<select id="ppE-ativo" aria-label="Status"><option value="1">Ativo</option><option value="0">Bloqueado</option></select>`;
    if (c === "unidade"){
      const falta = u.unidade !== "TODAS" && !UNIDADES.some(x => x[0] === u.unidade);
      return `<select id="ppE-unidade" aria-label="Unidade"><option value="TODAS">Todas as unidades</option>${UNIDADES.map(x => `<option value="${esc(x[0])}">${esc(x[0])} – ${esc(x[1])}</option>`).join("")}${falta ? `<option value="${esc(u.unidade)}">${esc(u.unidade)} (unidade apagada)</option>` : ""}</select>`;
    }
    // o perfil leva embaixo o que ele permite (como no Editar)
    if (c === "perfil") return `<select id="ppE-perfil" aria-label="Perfil" aria-describedby="ppE-perfDica">${Object.entries(NOME_PERFIL).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select><small class="pp-dica" id="ppE-perfDica"></small>`;
    const modelos = todosModelos().filter(m => !m.removido);
    return `<div class="pp-termos">${linhaChave("Todos os termos", "Inclui os termos cadastrados depois.", interruptor('id="ppE-todos"', !u.termos, "Todos os termos"))}
      <ul class="fu-termos" id="ppE-lista">${modelos.map(m => `<li><label class="chk"><input type="checkbox" value="${esc(familiaDe(m))}" ${u.termos && u.termos[familiaDe(m)] ? "checked" : ""}><span>${esc(m.nome)}${m.ativo ? "" : " <small>(inativo)</small>"}</span></label></li>`).join("") || '<li class="vazio">Nenhum termo cadastrado.</li>'}</ul></div>`;
  };
  const abrir = c => {
    if (!podeEditar(c) || abertos.has(c)) return;
    const l = $("#ppL-" + c, el); if (!l) return;
    abertos.add(c);
    const dd = $("dd", l); dd.innerHTML = editor(c); l.classList.add("editando");
    if (c === "ativo") $("#ppE-ativo").value = u.ativo === true ? "1" : "0";
    if (c === "unidade") $("#ppE-unidade").value = u.unidade;
    if (c === "perfil"){ const s = $("#ppE-perfil"), d = () => { $("#ppE-perfDica").textContent = dicaPerfil(s.value); }; s.value = u.perfil; d(); s.onchange = d; }
    if (c === "termos"){ const t = () => { $("#ppE-lista").hidden = $("#ppE-todos").checked; }; t(); $("#ppE-todos").onchange = t; }
    $("#ppSalvar").hidden = false;
    const f = dd.querySelector("input:not([type=checkbox]),select,textarea") || dd.querySelector("input");
    if (f){ f.focus(); if (c === "nome" || c === "tel") f.select(); }
  };
  const fecharEdicao = () => { abertos.clear(); pintarBox(true); };
  /* Só o que mudou de verdade vai para o banco e para o histórico. */
  const coletar = () => {
    const muda = {}, partes = [];
    if (abertos.has("nome")){
      const v = $("#ppE-nome").value.trim().slice(0, 80);
      if (!v) throw "Informe o nome.";
      if (v !== u.nome){ muda.nome = v; partes.push(`nome: ${u.nome} → ${v}`); }
    }
    // o telefone e o "Sobre" não vão para o histórico, só que mudaram
    if (abertos.has("tel")){
      const v = $("#ppE-tel").value.trim().replace(/\s+/g, " ");
      if (v && (!TEL_OK.test(v) || (v.match(/[0-9]/g) || []).length < 8)) throw "Telefone: informe o número com o DDD, usando só números, espaço, ponto, ( ), + e -.";
      if (v !== (u.tel || "")){ muda.tel = v || null; partes.push(v ? "telefone alterado" : "telefone apagado"); }
    }
    if (abertos.has("sobre")){
      const v = $("#ppE-sobre").value.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 500);
      if (v !== (u.sobre || "")){ muda.sobre = v || null; partes.push(v ? "“Sobre” alterado" : "“Sobre” apagado"); }
    }
    if (abertos.has("unidade")){ const v = $("#ppE-unidade").value; if (v && v !== u.unidade){ muda.unidade = v; partes.push(`unidade: ${nomeUn(u.unidade)} → ${nomeUn(v)}`); } }
    if (abertos.has("perfil")){ const v = $("#ppE-perfil").value; if (v && v !== u.perfil){ muda.perfil = v; partes.push(`perfil: ${NOME_PERFIL[u.perfil] || u.perfil} → ${NOME_PERFIL[v] || v}`); } }
    if (abertos.has("ativo")){ const v = $("#ppE-ativo").value === "1"; if (v !== (u.ativo === true)){ muda.ativo = v; partes.push(v ? "desbloqueado" : "bloqueado"); } }
    if (abertos.has("termos")){
      let t = null;
      if (!$("#ppE-todos").checked){
        const l = [...el.querySelectorAll("#ppE-lista input:checked")].map(x => x.value);
        if (!l.length) throw "Escolha pelo menos um termo ou ligue “Todos os termos”.";
        t = Object.fromEntries(l.map(k => [k, true]));
      }
      if (chavesTermos(t) !== chavesTermos(u.termos || null)){ muda.termos = t; partes.push("termos: " + (t ? Object.keys(t).join(", ") : "todos")); }
    }
    return {muda, partes};
  };
  const salvar = async () => {
    const err = m => { const e = $("#ppErr", el); if (e) e.textContent = m; };
    let r; try { r = coletar(); } catch(m){ return err(String(m)); }
    err("");
    const {muda, partes} = r;
    if (!partes.length){ fecharEdicao(); return toast("Nada foi alterado"); }
    const detalhe = `${u.email} · ${partes.join(" · ")}${eu ? " (pelo próprio usuário)" : ""}`;
    const gravar = async () => {
      // a própria pessoa só abre o nome, o telefone e o "Sobre" (as regras não deixam mudar o resto do próprio usuário)
      await db.ref("usuarios/" + uid).update(muda);
      Object.assign(u, muda); ["termos", "tel", "sobre"].forEach(k => { if (u[k] === null) delete u[k]; });
      if (eu && muda.nome){ perfil.nome = muda.nome; desenharSidebar(abaAtual); }
      auditar("USUARIO_SALVO", {}, detalhe, uid).then(recarregarLogs);
      toast(eu ? "Seu perfil foi atualizado" : "Usuário " + u.nome + " atualizado");
      fecharEdicao(); pintarCard();
    };
    // bloquear e dar ou tirar o perfil Administrador pedem confirmação (os dois juntos, numa confirmação só)
    const avisos = [];
    if (muda.perfil && (muda.perfil === "ADMIN" || u.perfil === "ADMIN")){
      const dar = muda.perfil === "ADMIN", un = muda.unidade || u.unidade;
      avisos.push({titulo: dar ? "Dar o perfil Administrador" : "Tirar o perfil Administrador", icone: ICON.user, classeOk: "",
        texto: dar ? (un === "TODAS" ? "Com Todas as unidades, a pessoa passa a poder tudo, inclusive cuidar de usuários, termos e configurações." : "A pessoa passa a ter todas as ações de termo da unidade dela.")
          : `A pessoa passa a ter só o que o perfil ${NOME_PERFIL[muda.perfil]} permite em Permissões.`});
    }
    if (muda.ativo === false) avisos.push({titulo: "Bloquear usuário", icone: IC_U.bloq, classeOk: "perigo-f",
      texto: "A pessoa perde o acesso ao painel na hora, até ser desbloqueada. O cadastro e o que ela fez continuam guardados."});
    if (avisos.length){
      const a = avisos.length === 1 ? avisos[0] : {titulo: "Confirmar alterações", icone: IC_U.bloq, classeOk: "perigo-f", texto: avisos.map(x => x.texto).join(" ")};
      return confirmar({titulo: a.titulo, sub: `${u.nome} · ${u.email}`, icone: a.icone, classeOk: a.classeOk, botao: muda.ativo === false && avisos.length === 1 ? "Bloquear e salvar" : avisos.length > 1 ? "Salvar alterações" : a.titulo,
        texto: a.texto, acao: async () => { await gravar(); return true; }});
    }
    const b = $("#ppOk", el); if (b) b.disabled = true;
    try { await comCarga("Salvando…", gravar); }
    catch(e){ err("Não foi possível salvar: " + msgErro(e)); }
    if (b && b.isConnected) b.disabled = false;
  };
  /* Senha: a própria pessoa troca informando a atual; o administrador manda o link para o e-mail da pessoa */
  const acaoSenha = async b => {
    if (!podeSenha()) return;
    if (eu) return abrirTrocaSenha();
    if (b.disabled) return;
    b.disabled = true;
    try {
      await comCarga("Enviando o link…", () => enviarLinkSenha(u.email));
      auditar("USUARIO_SALVO", {}, "link de senha nova enviado: " + u.email, uid).then(recarregarLogs);
      toast("Link de senha nova enviado para " + u.email);
    } catch(e){ toast("Não foi possível enviar o link: " + erroAuth(e), true); }
    if (b.isConnected) b.disabled = false;
  };
  /* Liberar login: apaga as senhas erradas (só o administrador geral, no perfil de outra pessoa) */
  const destravar = async b => {
    if (b.disabled) return; b.disabled = true;
    try { await comCarga("Liberando o login…", () => liberarLogin(u)); toast("Login liberado: " + u.nome); pintarCard(); pintarBox(); recarregarLogs(); }
    catch(e){ toast("Não foi possível liberar o login: " + msgErro(e), true); if (b.isConnected) b.disabled = false; }
  };

  /* ----- Atividade ----- */
  // o uid atual de cada pessoa: os registros do acesso antigo (antes de trocar o e-mail) contam para o novo
  const donos = () => { const m = {}; todosUsuarios.forEach(y => { if (!y.substituido) Object.keys(y.anteriores || {}).forEach(a => { m[a] = y.uid; }); }); return m; };
  let dono = {};
  // no perfil de um acesso antigo, os registros dele ficam com ele (não passam para o acesso novo)
  const de = id => id === uid && u && u.substituido ? id : dono[id] || id;
  const nomeQuem = x => {
    const k = de(x.uid); if (k === usuarioFb.uid) return "Você"; if (k === "paciente") return "Paciente";
    const c = todosUsuarios.find(y => y.uid === k); return (c && c.nome) || x.nome || "—";
  };
  // quem fez leva ao perfil da pessoa, quando ela está no cadastro
  const quemFez = x => {
    const n = esc(nomeQuem(x)), k = de(x.uid);
    if (k === usuarioFb.uid) return `<a href="#perfil">${n}</a>`;
    return todosUsuarios.some(y => y.uid === k) ? `<a href="#configuracoes/usuario/perfil/${esc(encodeURIComponent(k))}">${n}</a>` : n;
  };
  const itemAtividade = (x, comQuem) => {
    const [tom, ic] = TOM_EVENTO[x.evento] || ["navy", IC_U.raio], em = Number(x.em) || 0;
    const extra = esc([x.pedido ? "Pedido " + x.pedido : "", x.unidade ? nomeUnidade(x.unidade) : "", x.detalhe || ""].filter(Boolean).join(" · "));
    const sub = comQuem ? `<span class="pp-quem-fez">${quemFez(x)}</span>${extra ? " · " + extra : ""}` : extra;
    return `<li><span class="pp-ic t-${tom}" aria-hidden="true">${ic}</span><div><b>${esc(ROT_EVENTO[x.evento] || x.evento)}</b>${sub ? `<small>${sub}</small>` : ""}</div>${em ? `<time datetime="${new Date(em).toISOString()}" title="${esc(fmt(em))}">${esc(fmtHora(em))}</time>` : ""}</li>`;
  };
  /* Registros separados por dia (Hoje, Ontem, data); h é o nível do título de cada dia */
  const porDia = (vis, comQuem, h) => {
    let dia = "", s = "";
    vis.forEach(x => {
      const d = rotuloDia(Number(x.em) || 0);
      if (d !== dia){ if (dia) s += "</ul>"; dia = d; s += `<${h} class="pp-dia">${esc(d)}</${h}><ul class="pp-ativ">`; }
      s += itemAtividade(x, comQuem);
    });
    return dia ? s + "</ul>" : s;
  };
  const botaoAtual = (id, ocupado, rot) => `<button type="button" class="ic" id="${id}" title="Atualizar" aria-label="${rot}"${ocupado ? " disabled" : ""}>${ICON.ref}</button>`;
  // "Mostrar mais" abre a próxima página do que já foi lido; "Carregar registros mais antigos" lê outro lote do banco
  const botaoMais = (pre, total, vistos, fim, ocupado) => total > vistos ? `<button type="button" class="sec pp-mais" id="${pre}Mais">Mostrar mais ${num(Math.min(PAGINA_ATIVIDADE, total - vistos))}</button>`
    : !fim ? `<button type="button" class="sec pp-mais" id="${pre}Antigos"${ocupado ? " disabled" : ""}>${ocupado ? "Carregando…" : "Carregar registros mais antigos"}</button>` : "";
  const contaReg = (n, fim) => `${num(n)}${fim ? "" : "+"} registro${n === 1 && fim ? "" : "s"}`;
  const caixaAtiv = () => {
    const cab = `<div class="pp-cab"><h2 class="pp-h2">Atividade</h2>${botaoAtual("ppAtual", lendo, "Atualizar a atividade")}</div>`;
    if (erroEv) return cab + `<p class="vazio erro">${esc(erroEv)}</p>`;
    if (!evs) return cab + '<p class="vazio">Carregando…</p>';
    const conta = ev => evs.filter(x => x.evento === ev).length, login = evs.find(x => x.evento === "LOGIN");
    const nums = [["Último acesso", login ? fmt(login.em) : "—"], ["Links gerados", num(conta("LINK_GERADO"))], ["Links cancelados", num(conta("LINK_CANCELADO"))], ["PDFs baixados", num(conta("PDF_BAIXADO"))]];
    return cab + `<div class="pp-nums">${nums.map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join("")}</div>
      <p class="hint">${eu ? "Os números contam o que você fez" : "Os números contam o que a pessoa fez"} no sistema${acabou ? "" : `, nos ${num(evs.length)} registros mais recentes`}. Cada registro, com o dia e a hora, fica em “${admin ? "Todas as atividades" : "Minhas atividades"}”, ao lado${admin && !eu ? ", já filtrado por esta pessoa" : ""}. Os registros não podem ser alterados nem apagados.</p>`;
  };
  /* ----- O histórico ao lado: Todas as atividades (administrador geral) ou Minhas atividades ----- */
  const fonte = () => admin ? {l: gEvs, erro: gErro, ocupado: gLendo, fim: gAcabou} : {l: evs, erro: erroEv, ocupado: lendo, fim: acabou};
  const caixaGeral = () => {
    const f = fonte(), tit = admin ? "Todas as atividades" : "Minhas atividades";
    const cab = `<div class="pp-cab"><div><h2 class="pp-h2" id="ppGT">${tit}</h2><p class="pp-txt">${admin ? "Tudo o que é feito no sistema, por todos os usuários" : "Tudo o que você fez no sistema"}</p></div>${botaoAtual("ppGAtual", f.ocupado, "Atualizar " + tit.toLowerCase())}</div>`;
    if (f.erro) return cab + `<p class="vazio erro">${esc(f.erro)}</p>`;
    if (!f.l) return cab + '<p class="vazio">Carregando…</p>';
    let base = f.l, filtroQuem = "";
    if (admin){
      dono = donos();
      // pessoas que aparecem nos registros, com o nome do cadastro; você primeiro e os pacientes no fim
      const pessoas = new Map();
      if (!eu && u) pessoas.set(uid, u.nome);   // o perfil aberto aparece no filtro mesmo sem registros
      f.l.forEach(x => {
        const k = de(x.uid); if (pessoas.has(k)) return;
        const c = todosUsuarios.find(y => y.uid === k);
        pessoas.set(k, k === usuarioFb.uid ? "Você" : k === "paciente" ? "Pacientes (pelo link do termo)" : (c && c.nome) || x.nome || k);
      });
      const ordem = [...pessoas].sort((a, b) => (b[0] === usuarioFb.uid) - (a[0] === usuarioFb.uid) || (a[0] === "paciente") - (b[0] === "paciente") || String(a[1]).localeCompare(String(b[1]), "pt-BR"));
      if (gQuem && !pessoas.has(gQuem)) gQuem = "";
      // a pessoa: o que ela fez e o que mudaram no cadastro dela (alvo)
      if (gQuem) base = f.l.filter(x => de(x.uid) === gQuem || (x.alvo && de(x.alvo) === gQuem));
      filtroQuem = `<select id="ppGQuem" aria-label="Filtrar por pessoa"><option value="">Todas as pessoas (${num(pessoas.size)})</option>${ordem.map(([k, v]) => `<option value="${esc(k)}"${k === gQuem ? " selected" : ""}>${esc(v)}</option>`).join("")}</select>`;
    }
    const conta = ev => base.filter(x => x.evento === ev).length, tipos = Object.keys(ROT_EVENTO).filter(k => conta(k));
    if (gEv && !tipos.includes(gEv)) gEv = "";
    const l = gEv ? base.filter(x => x.evento === gEv) : base, vis = l.slice(0, gMostrar);
    return cab + `<div class="pp-g-filtros">${filtroQuem}
        <select id="ppGEv" aria-label="Filtrar por evento"><option value="">Todos os eventos (${num(base.length)})</option>${tipos.map(k => `<option value="${k}"${k === gEv ? " selected" : ""}>${esc(ROT_EVENTO[k])} (${num(conta(k))})</option>`).join("")}</select></div>
      <div class="pp-g-info"><span class="pp-conta">${contaReg(f.l.length, f.fim)}</span><small>${l.length > vis.length ? `Mostrando ${num(vis.length)} de ${num(l.length)}` : l.length !== f.l.length ? `${num(l.length)} no filtro` : ""}</small></div>
      <div class="pp-g-lista" id="ppGL" tabindex="0" aria-label="${tit}">${l.length ? porDia(vis, admin, "h3") : `<p class="vazio">${f.l.length ? "Nenhum registro neste filtro." : "Nenhuma atividade registrada ainda."}</p>`}
        ${botaoMais("ppG", l.length, vis.length, f.fim, f.ocupado)}</div>
      <p class="pp-g-pe">Os registros não podem ser alterados nem apagados.${admin ? ' <a href="#configuracoes/dados/historico">Ver por período</a>' : ""}</p>`;
  };
  // redesenha sem perder a rolagem da lista; topo = true volta ao começo (filtro trocado)
  const pintarGeral = (topo = false) => {
    const g = $("#ppGeral", el); if (!g) return;
    const sc = $("#ppGL", g), y = sc && !topo ? sc.scrollTop : 0;
    g.innerHTML = caixaGeral();
    const n = $("#ppGL", g); if (n) n.scrollTop = y;
    if (gFoco){ const f = $("#" + gFoco, g) || (gFoco === "ppGMais" ? $("#ppGAntigos", g) : null); if (f && !f.disabled){ f.focus({preventScroll: true}); gFoco = ""; } }
  };
  const lerGeral = () => {
    if (!admin || gLendo) return;
    gLendo = true; pintarGeral();
    db.ref("auditoria").orderByChild("em").limitToLast(gLimite).once("value").then(s => {
      const l = []; s.forEach(c => { const v = c.val(); if (v) l.push(v); });
      gEvs = l.sort((a, b) => (b.em || 0) - (a.em || 0)); gAcabou = l.length < gLimite; gErro = "";
    }).catch(e => { gErro = msgErro(e); }).then(() => { gLendo = false; pintarGeral(); });
  };
  const pintarRegistros = () => { if (aba === "ativ") pintarBox(); if (!admin) pintarGeral(); };
  /* Os registros da pessoa (e dos acessos antigos dela), do mais novo para o mais antigo. O filtro pelo uid se repete aqui, por garantia. */
  // devolve a leitura em andamento (a troca de aba espera por ela com a tela de carregamento aberta)
  let leitura = Promise.resolve();
  const lerAtividade = () => {
    if (lendo || !u) return leitura;
    lendo = true; pintarRegistros();
    const ids = uidsDaPessoa(u), lim = limite;
    return leitura = Promise.all(ids.map(id => db.ref("auditoria").orderByChild("uid").equalTo(id).limitToLast(lim).once("value"))).then(ss => {
      const l = []; let cheio = false;
      ss.forEach((s, i) => { let n = 0; s.forEach(c => { const v = c.val(); if (v && v.uid === ids[i]){ l.push(v); n++; } }); if (n >= lim) cheio = true; });
      evs = l.sort((a, b) => (b.em || 0) - (a.em || 0)); acabou = !cheio; erroEv = "";
    }).catch(e => { erroEv = msgErro(e); }).then(() => { lendo = false; pintarRegistros(); });
  };
  // depois de salvar alguma coisa aqui, os números e o histórico já mostram o registro novo
  const recarregarLogs = () => {
    if (!el.isConnected) return;
    lerAtividade();
    if (admin) lerGeral();
  };

  /* ----- Desenho ----- */
  const pintarCard = () => {
    const c = $("#ppCard", el); if (!c) return;
    // o administrador geral tem "Acessos e ações" em todo perfil, inclusive no dele
    const p = esc(String(u.perfil).toLowerCase()), acoes = admin && listaUsuarios.some(x => x.uid === uid);
    $("#ppTit").textContent = proprio ? "Meu perfil" : u.nome + (eu ? " (você)" : "");
    c.innerHTML = `<span class="pp-av ${p}" aria-hidden="true">${esc(iniciais(u.nome))}</span>
      <div class="pp-quem"><b class="pp-nome">${esc(u.nome)}</b><span class="pp-mail">${esc(u.email)}</span>
        <dl class="pp-stats"><div><dt>Membro desde</dt><dd>${esc(soData(desde))}</dd></div><div><dt>Unidade</dt><dd>${esc(nomeUn(u.unidade))}</dd></div>
          <div><dt>Perfil</dt><dd>${esc(NOME_PERFIL[u.perfil] || u.perfil)}</dd></div><div><dt>Status</dt><dd>${pilulaSituacao(u)}</dd></div></dl></div>
      ${acoes ? `<button type="button" class="sec pp-acoes" id="ppAcoes">${ICON.user} Acessos e ações</button>` : ""}`;
    if ($("#ppAcoes", c)) $("#ppAcoes", c).onclick = () => abrirUsuario(uid, true);
    const s = $("#ppSenha", el); if (s) s.hidden = !podeSenha();
  };
  // com dados abertos para editar, a caixa Sobre não é redesenhada (o que foi digitado fica)
  const pintarBox = (forcar = false) => {
    const box = $("#ppBox", el); if (!box || !u) return;
    if (aba === "sobre" && abertos.size && !forcar) return;
    box.innerHTML = aba === "sobre" ? caixaSobre() : caixaAtiv();
  };
  const montar = () => {
    el.classList.add("com-geral");
    el.innerHTML = `<div class="pp-esq"><section class="pp-card" id="ppCard"></section>
      <div class="pp-meio"><nav class="pp-nav" aria-label="Perfil">
          <button type="button" data-aba="sobre" aria-pressed="true">${IC_U.sobre}<span>Sobre</span></button>
          <button type="button" data-aba="ativ" aria-pressed="false">${IC_U.ativ}<span>Atividade</span></button>
          <button type="button" class="pp-nav-senha" id="ppSenha" title="${eu ? "Troque a sua senha informando a senha atual" : "Manda para o e-mail da pessoa o link para criar uma senha nova (vale 1 hora)"}">${IC_U.chave}<span>${eu ? "Alterar senha" : "Redefinir senha"}</span></button></nav>
        <section class="pp-box" id="ppBox"></section></div></div>
      <aside class="pp-geral" id="ppGeral" aria-labelledby="ppGT"></aside>`;
    const g = $("#ppGeral", el);
    g.onclick = e => {
      const t = e.target.closest("button"); if (!t || t.disabled) return;
      if (t.id === "ppGAtual"){ gFoco = "ppGAtual"; return admin ? lerGeral() : lerAtividade(); }
      if (t.id === "ppGMais"){ gMostrar += PAGINA_ATIVIDADE; gFoco = "ppGMais"; return pintarGeral(); }
      if (t.id === "ppGAntigos"){
        gMostrar += PAGINA_ATIVIDADE; gFoco = "ppGMais";
        if (admin){ gLimite += LOTE_ATIVIDADE; return lerGeral(); }
        limite += LOTE_ATIVIDADE; return lerAtividade();
      }
    };
    g.onchange = e => {
      const id = e.target.id;
      if (id === "ppGQuem") gQuem = e.target.value; else if (id === "ppGEv") gEv = e.target.value; else return;
      gMostrar = PAGINA_ATIVIDADE; gFoco = id; pintarGeral(true);
    };
    $(".pp-nav", el).onclick = e => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.id === "ppSenha") return acaoSenha(b);
      const a = b.dataset.aba; if (!a || a === aba) return;
      if (abertos.size){ toast("Salve ou descarte as alterações antes de trocar de aba.", true); const ok = $("#ppOk", el); if (ok) ok.focus(); return; }
      aba = a;
      el.querySelectorAll(".pp-nav [data-aba]").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.aba === aba)));
      // a tela de carregamento leve (azul translúcida) cobre a troca de aba; na Atividade, até os números chegarem
      comCarga(aba === "ativ" ? "Abrindo a Atividade…" : "Abrindo o Sobre…", () => { pintarBox(true); return aba === "ativ" && !evs ? lerAtividade() : null; });
    };
    const box = $("#ppBox", el);
    box.onclick = e => {
      const v = e.target.closest(".pp-valor[data-campo]"); if (v) return abrir(v.dataset.campo);
      const t = e.target.closest("button"); if (!t || t.disabled) return;
      if (t.id === "ppDesc") return fecharEdicao();
      if (t.id === "ppOk") return salvar();
      if (t.hasAttribute("data-senha")) return acaoSenha(t);
      if (t.hasAttribute("data-destrava")) return destravar(t);
      if (t.id === "ppAtual") return lerAtividade();
    };
    box.onkeydown = e => {
      if (aba !== "sobre" || !abertos.size) return;
      if (e.key === "Enter" && e.target.matches("input:not([type=checkbox])")){ e.preventDefault(); salvar(); }
    };
    // Esc com dados abertos para editar fecha a edição (antes de voltar de página). Com algo mudado, pergunta
    // antes, como nas janelas: "Salvar" grava, "Cancelar" descarta, Esc volta para a edição.
    escTela = () => {
      if (aba !== "sobre" || !abertos.size) return false;
      const descartar = () => { fecharEdicao(); const b = $('.pp-nav [data-aba="sobre"]', el); if (b) b.focus(); };
      let mudou; try { mudou = coletar().partes.length > 0; } catch(_){ mudou = true; }   // valor que não passa na validação também é mudança
      if (mudou) avisoNaoSalvo(salvar, descartar); else descartar();
      return true;
    };
  };
  const pintar = () => {
    if (!el.isConnected || !carregou) return;
    if (erroU || !u) el.classList.remove("com-geral");
    if (erroU) return el.innerHTML = `<p class="vazio erro">${esc(erroU)}</p>`;
    if (!u){
      $("#ppTit").textContent = proprio ? "Meu perfil" : "Perfil";
      return el.innerHTML = proprio ? '<p class="vazio">Não foi possível carregar o seu perfil.</p>' : '<p class="vazio">Usuário não encontrado. <a href="#configuracoes/usuario/lista">Voltar para Grupos</a></p>';
    }
    if (desde === null){
      desde = u.criadoEm || 0;
      if (!desde && admin) db.ref("cadastros/" + uid + "/em").once("value").then(s => { desde = s.val() || 0; if (desde){ pintarCard(); pintarBox(); } }).catch(() => {});
      // a trava das senhas erradas fica no registro do login (para o status Senha travada)
      if (u.email) db.ref(chaveLogin(u.email) + "/falhas/ate").once("value").then(s => { travas[uid] = Number(s.val()) || 0; if (travaDe(u)){ pintarCard(); pintarBox(); } }).catch(() => {});
    }
    if (!$("#ppCard", el)){
      montar();
      lerAtividade();
      if (admin){ if (gEvs || gErro) pintarGeral(); else lerGeral(); }
    }
    pintarCard(); pintarBox();
  };
  // o administrador geral lê todos os usuários; os outros, só o próprio registro (as regras são assim)
  if (admin) ouvirUsuarios(erro => { carregou = true; erroU = erro || ""; u = todosUsuarios.find(x => x.uid === uid) || null; pintar(); });
  else {
    const ref = db.ref("usuarios/" + uid);
    const cb = ref.on("value", s => { carregou = true; erroU = ""; const v = s.val(); u = v ? Object.assign({uid}, v) : null; pintar(); },
      e => { carregou = true; erroU = msgErro(e); pintar(); });
    desligar.push(() => ref.off("value", cb));
  }
}

/* Permissões por perfil: o administrador tem todas; supervisora e atendente são ligadas aqui */
const SO_ADMIN = [
  ["Gerenciar usuários e permissões", "Cadastrar, editar e apagar usuários e mudar estas permissões."],
  ["Mudar o perfil e a unidade dos usuários", "No perfil da pessoa ou em Configurações → Usuários (janela do usuário ou Editar). Ninguém muda o próprio."],
  ["Configurar Gerais", "Número do pedido e unidades."],
  ["Cadastrar e editar termos", "Termos novos, versões novas e apagar."],
  ["Ver o histórico de eventos", "Quem entrou, gerou, cancelou e alterou configurações."]
];
function cfgPermissoes(){
  const perfis = Object.keys(NOME_PERFIL);
  $("#cfgCorpo").innerHTML = `<div class="perfis">${perfis.map(p => `<div class="perfil-c"><span class="u-av ${p.toLowerCase()}" aria-hidden="true">${ICON.user}</span>
      <div><b>${NOME_PERFIL[p]}</b><small>${DESC_PERFIL[p]}</small><span class="perfil-n" data-n="${p}"></span></div></div>`).join("")}</div>
    <section class="card"><h2>Permissões por perfil</h2>
      <p class="hint">Ligue ou desligue o que cada perfil pode fazer. Vale na hora para todos os usuários do perfil. O administrador tem todas as permissões.</p>
      <div class="tbw"><table class="tb perm" id="cfgPerm"><thead><tr><th>Permissão</th>${perfis.map(p => `<th>${NOME_PERFIL[p]}</th>`).join("")}</tr></thead><tbody></tbody></table></div>
      <p class="hint perm-leg"><span class="cad">${ICON.cadeado}</span> Conferida também pelo banco de dados: vale mesmo fora do painel. As outras mudam o que aparece na tela.</p></section>`;
  desenharPermissoes();
  $("#cfgPerm").onchange = async e => {
    const inp = e.target.closest("[data-perfil]"); if (!inp) return;
    const p = inp.dataset.perfil, k = inp.closest("[data-k]").dataset.k, v = inp.checked, rot = PERMISSOES.flatMap(g => g.itens).find(x => x[0] === k)[1];
    if (!await salvarConfig(() => db.ref("config/permissoes/" + p + "/" + k).set(v), `${NOME_PERFIL[p]}: ${v ? "liberado" : "bloqueado"} · ${rot}`, `permissão ${p}.${k} = ${v}`)) inp.checked = !v;
  };
  ouvirUsuarios(() => perfis.forEach(p => {
    const el = $(`[data-n="${p}"]`); if (!el) return;
    const n = listaUsuarios.filter(u => u.perfil === p).length; el.textContent = `${n} usuário${n === 1 ? "" : "s"}`;
  }));
}
function desenharPermissoes(){
  const tb = $("#cfgPerm tbody"); if (!tb) return;
  if (tb.dataset.feito){   // já desenhada: só acerta as chaves (não tira o foco de quem está usando o teclado)
    tb.querySelectorAll("[data-perfil]").forEach(i => { i.checked = permPerfil(i.dataset.perfil, i.closest("[data-k]").dataset.k); });
    return;
  }
  tb.dataset.feito = "1";
  const cad = '<span class="cad" title="Conferida também pelo banco de dados">' + ICON.cadeado + "</span>";
  tb.innerHTML = PERMISSOES.map(g => `<tr class="grupo"><th colspan="4">${g.grupo}</th></tr>` + g.itens.map(([k, rot, desc, banco]) => `<tr data-k="${k}">
      <td><b>${rot}</b>${banco ? cad : ""}<small class="bloco">${desc}</small></td>
      <td>${interruptor("", true, "Administrador: " + rot, true)}</td>
      ${["SUPERVISORA", "ATENDENTE"].map(p => `<td>${interruptor(`data-perfil="${p}"`, permPerfil(p, k), NOME_PERFIL[p] + ": " + rot)}</td>`).join("")}</tr>`).join("")).join("")
    + `<tr class="grupo"><th colspan="4">Administração · só administrador de Todas as unidades</th></tr>` + SO_ADMIN.map(([rot, desc]) => `<tr>
      <td><b>${rot}</b>${cad}<small class="bloco">${desc}</small></td><td>${interruptor("", true, "Administrador: " + rot, true)}</td>
      <td>${interruptor("", false, "Supervisora: " + rot, true)}</td><td>${interruptor("", false, "Colaborador: " + rot, true)}</td></tr>`).join("");
}

/* ---------- Termos ----------
   O PDF assinado é refeito a partir do termo usado na assinatura. Por isso editar cria uma
   versão nova (com outro código) e apagar só esconde: o PDF antigo continua guardado, e os
   termos já assinados com ele continuam baixando iguais ao que o paciente assinou. */
const infoModelo = m => `${(m.versao || 1) > 1 ? "versão " + m.versao + " · " : ""}${m.paginas} página${m.paginas > 1 ? "s" : ""} · assinatura ${m.paginaAssinatura ? "na página " + m.paginaAssinatura : "em página própria"}`;
const situacaoModelo = m => m.removido ? (m.removido.tipo === "SUBSTITUIDO" ? ["Versão antiga", "exp"] : ["Apagado", "can"]) : m.ativo ? ["Ativo", "ok"] : ["Inativo", "exp"];
const eventoTermo = (id, tipo, detalhe = "") => ({["historicoTermos/" + id + "/" + db.ref("historicoTermos").push().key]: {em: TS(), tipo, por: String(perfil.nome).slice(0, 80), detalhe: String(detalhe).slice(0, 200)}});
function cfgTermos(){
  $("#cfgCorpo").innerHTML = `<section class="card"><div class="lh"><h2>Termos cadastrados</h2>
      <label class="tg-rot">${interruptor('id="tAntigos"', false, "Mostrar versões antigas e apagados")}<span>Mostrar versões antigas e apagados</span></label></div>
    <p class="hint">Só os ativos aparecem no Atendimento. Editar cria uma versão nova do termo: a anterior sai da lista, mas fica guardada para os termos já assinados com ela.</p>
    <div id="cfgTermos"></div></section>`;
  desenharTermos();
  $("#tAntigos").onchange = desenharTermos;
  $("#cfgTermos").onchange = async e => {   // ativar e desativar
    const inp = e.target.closest("[data-ativo]"); if (!inp) return;
    const id = inp.closest("[data-id]").dataset.id, v = inp.checked;
    const ups = Object.assign({[MODELOS[id] ? "config/geral/termoPadraoAtivo" : "modelos/" + id + "/ativo"]: v}, eventoTermo(id, v ? "ATIVADO" : "DESATIVADO"));
    if (!await salvarConfig(() => db.ref().update(ups), v ? "Termo ativado" : "Termo desativado", `${nomeModelo(id)} · ativo = ${v}`, "TERMO_SALVO") && $("#cfgTermos")) desenharTermos();
  };
  $("#cfgTermos").onclick = e => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const m = todosModelos().find(x => x.id === b.closest("[data-id]").dataset.id); if (!m) return;
    ({ver: verTermo, editar: editarTermo, rastro: rastroTermo, apagar: apagarTermo})[b.dataset.act](m);
  };
}
function desenharTermos(){
  const el = $("#cfgTermos"); if (!el) return;
  const antigos = $("#tAntigos").checked;
  const l = todosModelos().filter(m => antigos || !m.removido)
    .sort((a, b) => !!a.removido - !!b.removido || !!b.padrao - !!a.padrao || (b.criadoEm || 0) - (a.criadoEm || 0));
  el.innerHTML = !l.length ? '<p class="vazio">Nenhum termo cadastrado. Cadastre um em Novo termo.</p>' : `<div class="tbw"><table class="tb cfg-tb lista-termos"><thead><tr><th>Termo</th><th>Cadastrado</th><th>Ativo</th><th>Ações</th></tr></thead><tbody>${l.map(m => {
    const fora = !!m.removido, [sit, cls] = situacaoModelo(m), nome = esc(m.nome);
    return `<tr data-id="${esc(m.id)}" class="${fora ? "fora" : ""}">
      <td><b>${nome}</b><small class="bloco">${esc(infoModelo(m))}</small></td>
      <td>${m.padrao ? "Termo do sistema" : esc(fmt(m.criadoEm))}${m.criadoPor ? `<small class="bloco">por ${esc(m.criadoPor)}</small>` : ""}</td>
      <td>${fora ? `<span class="st ${cls}">${sit}</span>` : interruptor("data-ativo", m.ativo, "Termo ativo: " + m.nome)}</td>
      <td><div class="stc">
        <button type="button" class="ic" data-act="ver" title="Ver o PDF" aria-label="Ver o PDF de ${nome}">${ICON.olho}</button>
        ${fora ? "" : `<button type="button" class="ic" data-act="editar" title="Editar: nome, PDF ou lugar da assinatura" aria-label="Editar ${nome}">${ICON.lapis}</button>`}
        <button type="button" class="ic" data-act="rastro" title="Rastreabilidade: versões e alterações" aria-label="Rastreabilidade de ${nome}">${ICON.hist}</button>
        ${fora ? "" : `<button type="button" class="ic perigo" data-act="apagar" title="Apagar" aria-label="Apagar ${nome}">${ICON.lixo}</button>`}
      </div></td></tr>`; }).join("")}</tbody></table></div>`;
}
/* Olho: o PDF do termo numa janela */
async function verTermo(m){
  const j = abrirJanela({titulo: m.nome, sub: infoModelo(m), classe: "jan-pdf"});
  j.corpo.innerHTML = '<div class="cfg-previa"><p class="vazio">Carregando…</p></div>';
  const el = $(".cfg-previa", j.corpo);
  try {
    const r = await carregarModelo(m.id); if (!r) throw new Error("arquivo não encontrado");
    if (!el.isConnected) return;
    j.topo.innerHTML = `<a class="btn sec jan-link" href="${urlModelo(m.id, r.bytes)}" target="_blank" rel="noopener">${ICON.open} Abrir em nova aba</a>`;
    await desenharPdf(r.bytes, el, () => el.isConnected);
  } catch(e){ registrarErro("ver termo", e); if (el.isConnected) el.innerHTML = `<p class="vazio erro">Não foi possível abrir o termo: ${esc(msgErro(e))}</p>`; }
}
function apagarTermo(m){
  confirmar({titulo: "Apagar termo", sub: m.nome, botao: "Apagar termo",
    texto: "O termo sai da lista e do Atendimento. O PDF fica guardado: os termos já assinados com ele continuam podendo ser baixados.",
    aviso: "Links deste termo que ainda estão pendentes continuam valendo até vencer. Para impedir a assinatura, cancele-os pelo olho no histórico.",
    acao: () => {
      const rem = {em: TS(), tipo: "APAGADO"}, ups = eventoTermo(m.id, "APAGADO");
      if (m.padrao){ ups["config/geral/termoPadraoAtivo"] = false; ups["config/geral/termoPadraoRemovido"] = rem; }
      else { ups["modelos/" + m.id + "/ativo"] = false; ups["modelos/" + m.id + "/removido"] = rem; }
      return salvarConfig(() => db.ref().update(ups), "Termo apagado", "apagado: " + m.nome, "TERMO_SALVO");
    }});
}
/* Rastreabilidade: todas as versões do termo e o que foi feito com cada uma */
const ROT_HIST_TERMO = {CRIADO: ["Termo cadastrado", "ok"], VERSAO: ["Versão nova cadastrada", "ok"], SUBSTITUIDO: ["Trocado por uma versão nova", ""], ATIVADO: ["Termo ativado", "ok"],
  DESATIVADO: ["Termo desativado", ""], APAGADO: ["Termo apagado", "erro"], SISTEMA: ["Termo do sistema", "ok"]};
async function rastroTermo(m){
  const fam = familiaDe(m), versoes = todosModelos().filter(x => familiaDe(x) === fam).sort((a, b) => (a.versao || 1) - (b.versao || 1) || (a.criadoEm || 0) - (b.criadoEm || 0));
  const atual = versoes.filter(x => !x.removido).pop() || versoes[versoes.length - 1], [sit, cls] = situacaoModelo(atual);
  const j = abrirJanela({titulo: "Rastreabilidade do termo", sub: atual.nome, topo: `<span class="st ${cls}">${sit}</span>`, classe: "rastreio"});
  j.corpo.innerHTML = '<p class="vazio">Carregando…</p>';
  let ev;
  try { ev = [].concat(...await Promise.all(versoes.map(v => db.ref("historicoTermos/" + v.id).once("value").then(s => Object.values(s.val() || {}).map(x => Object.assign({v: v.versao || 1}, x)))))); }
  catch(e){ if (j.d.isConnected) j.corpo.innerHTML = `<p class="vazio erro">${esc(msgErro(e))}</p>`; return; }
  if (!j.d.isConnected) return;
  versoes.forEach(v => {   // termos cadastrados antes do histórico existir
    if (!ev.some(x => x.v === (v.versao || 1) && /^(CRIADO|VERSAO)$/.test(x.tipo)))
      ev.push({v: v.versao || 1, em: v.criadoEm || 0, tipo: v.padrao ? "SISTEMA" : "CRIADO", por: v.criadoPor || "", detalhe: v.padrao ? "já vem instalado no sistema" : ""});
  });
  ev.sort((a, b) => (a.em || 0) - (b.em || 0));
  j.corpo.innerHTML = secaoJanela(ICON.file, "Versões", `<div class="tbw"><table class="tb rs-tb"><thead><tr><th>Versão</th><th>Nome</th><th>Cadastrada</th><th>Situação</th><th></th></tr></thead><tbody>${versoes.map(v => { const [s, c] = situacaoModelo(v); return `<tr data-id="${esc(v.id)}">
      <td><b>v${v.versao || 1}</b></td><td>${esc(v.nome)}<small class="bloco">${esc(infoModelo(v).replace(/^versão \d+ · /, ""))}</small></td>
      <td class="nw">${v.padrao ? "Termo do sistema" : esc(fmt(v.criadoEm))}${v.criadoPor ? `<small class="bloco">por ${esc(v.criadoPor)}</small>` : ""}</td>
      <td><span class="st ${c}">${s}</span></td><td><button type="button" class="ic" data-ver title="Ver o PDF desta versão" aria-label="Ver o PDF da versão ${v.versao || 1}">${ICON.olho}</button></td></tr>`; }).join("")}</tbody></table></div>`,
      `<small>${versoes.length} ${versoes.length === 1 ? "versão" : "versões"}</small>`)
    + secaoJanela(ICON.hist, "Histórico", `<ol class="rastro">${ev.map(x => { const [rot, c] = ROT_HIST_TERMO[x.tipo] || [x.tipo, ""];
        return `<li class="${c}"><time>${x.em ? esc(fmtS(x.em)) : "Desde a instalação"}</time><b>${versoes.length > 1 ? `Versão ${x.v} · ` : ""}${esc(rot)}</b><small>${esc([x.por ? "por " + x.por : "", x.detalhe].filter(Boolean).join(" · "))}</small></li>`; }).join("")}</ol>`,
      `<small>${ev.length} registro${ev.length === 1 ? "" : "s"}</small>`)
    + '<p class="hint rs-nota">Cada versão fica guardada: os termos assinados com ela continuam baixando iguais ao que o paciente assinou.</p>';
  j.corpo.onclick = e => { const b = e.target.closest("[data-ver]"); if (b){ const v = versoes.find(x => x.id === b.closest("tr").dataset.id); if (v) verTermo(v); } };
}

const PDF_MAX_MB = 3, ASS_LARG = 275, ASS_ALT = 125;   // espaço da assinatura no papel, em pontos
const REGISTRO_TERMO = "Uma página só para a assinatura é criada depois da última página do termo.";
const OP_REGISTRO = '<option value="0">Numa página de assinatura, criada no final</option>';
const camposTermo = (botao, editar) => `
      <label>Nome do termo <input id="tNome" maxlength="120" placeholder="Ex.: Consentimento para coleta domiciliar"></label>
      <label>${editar ? `Trocar o arquivo PDF (opcional, até ${PDF_MAX_MB} MB)` : `Arquivo PDF (até ${PDF_MAX_MB} MB)`} <input id="tArq" type="file" accept="application/pdf,.pdf"></label>
      <label>Onde fica a assinatura <select id="tPag" disabled>${OP_REGISTRO}</select></label>
      <p class="hint" id="tDica">${REGISTRO_TERMO}</p>
      <div class="err" id="tErr" role="alert"></div>
      <button id="tOk" class="full" data-salvar>${botao}</button>`;
function cfgNovoTermo(){
  $("#cfgCorpo").innerHTML = `<div class="cols">
    <section class="card"><h2>Novo termo</h2>${camposTermo("Cadastrar termo")}</section>
    <section class="card pv"><div class="ph"><h2>Prévia</h2><small id="tInfo"></small></div><div id="tPrevia" class="cfg-previa"><p class="vazio">Escolha um arquivo PDF.</p></div></section></div>`;
  formTermo($("#cfgCorpo"), null, null);
}
/* Editar: a mesma tela do Novo termo, numa janela, já com o PDF atual na prévia */
function editarTermo(m){
  const j = abrirJanela({titulo: "Editar termo", sub: m.nome + ((m.versao || 1) > 1 ? " · versão " + m.versao : ""), classe: "jan-termo", fixa: true});
  j.corpo.innerHTML = `<div class="jan-2col">
    <div class="jan-sec"><div class="jan-sec-c">${camposTermo("Salvar versão " + ((m.versao || 1) + 1), true)}
      <p class="hint jan-nota">A versão atual sai da lista, mas fica guardada: os termos já assinados com ela continuam podendo ser baixados.</p></div></div>
    <div class="card pv"><div class="ph"><h2>Prévia</h2><small id="tInfo"></small></div><div id="tPrevia" class="cfg-previa"><p class="vazio">Carregando o PDF atual…</p></div></div></div>`;
  formTermo(j.corpo, m, j);
}
/* Formulário do termo (novo ou versão nova). base: termo que está sendo editado. */
function formTermo(raiz, base, janela){
  const q = s => $(s, raiz), el = q("#tPrevia"), naTela = () => el.isConnected;
  let bytes = null, doc = null, pos = null, vez = 0, trocou = false;
  const err = m => { if (naTela()) q("#tErr").textContent = m; };
  /* sem arquivo novo e na mesma página: o lugar da assinatura continua o da versão atual */
  const manterLugar = () => !!base && !trocou && !pos && !!base.quadro && base.paginaAssinatura > 0 && Number(q("#tPag").value) === base.paginaAssinatura;
  const opcoes = n => {
    q("#tPag").innerHTML = OP_REGISTRO + Array.from({length: n}, (_, i) => `<option value="${i + 1}">Na página ${i + 1}</option>`).join("");
    q("#tPag").disabled = false; q("#tInfo").textContent = `PDF · ${n} página${n > 1 ? "s" : ""}`;
  };

  const mostrar = async () => {
    const minha = ++vez, vale = () => minha === vez && naTela(), n = Number(q("#tPag").value); pos = null; err("");
    q("#tDica").textContent = n ? "Clique na página, no lugar onde a assinatura deve ficar. A caixa mostra o espaço usado pela assinatura e pelos dados." : REGISTRO_TERMO;
    try {
      if (!n) return await desenharPdf(bytes, el, vale);
      const {cv, pg} = await desenharPagina(doc, n, Math.max(280, el.clientWidth));
      if (!vale()) return;
      const [vx0, vy0, vx1, vy1] = pg.view, pw = vx1 - vx0, ph = vy1 - vy0;
      if (pg.rotate || pw < ASS_LARG || ph < ASS_ALT){
        q("#tPag").value = "0"; mostrar();
        return err("Essa página está girada ou é pequena demais para receber a assinatura. Use a página de assinatura.");
      }
      const folha = document.createElement("div"), caixa = document.createElement("div");
      folha.className = "cfg-folha"; caixa.className = "cfg-caixa"; caixa.textContent = "Assinatura do paciente"; caixa.hidden = true;
      folha.append(cv, caixa); el.innerHTML = ""; el.append(folha);
      const poeCaixa = (x, y, w, h) => { caixa.hidden = false; caixa.style.cssText = `left:${x / pw * 100}%;top:${y / ph * 100}%;width:${w / pw * 100}%;height:${h / ph * 100}%`; };
      if (manterLugar()){
        const qd = base.quadro;
        poeCaixa(qd.x0 - vx0, Math.max(0, qd.top - 6), qd.x1 - qd.x0, qd.bottom - qd.top + 6);
        q("#tDica").textContent = "A caixa mostra o lugar atual da assinatura. Para mudar, clique em outro ponto da página.";
      }
      folha.onclick = e => {
        const r = cv.getBoundingClientRect(), entre = (v, max) => Math.min(max, Math.max(0, v));
        const x = entre((e.clientX - r.left) / r.width * pw - ASS_LARG / 2, pw - ASS_LARG), y = entre((e.clientY - r.top) / r.height * ph - ASS_ALT / 2, ph - ASS_ALT);
        pos = {x: vx0 + x, y: vy1 - y};   // canto superior esquerdo, nas coordenadas do PDF
        poeCaixa(x, y, ASS_LARG, ASS_ALT); err("");
      };
    } catch(e){ registrarErro("prévia", e); if (vale()) el.innerHTML = `<p class="vazio erro">Não foi possível mostrar a prévia: ${esc(msgErro(e))}</p>`; }
  };

  const carregarBase = async () => {   // editar: começa com o PDF e o lugar da versão atual
    const minha = ++vez;
    try {
      const r = await carregarModelo(base.id); if (!r) throw new Error("arquivo não encontrado");
      const d = await abrirPdfJs(r.bytes);
      if (minha !== vez || !naTela()) return;
      bytes = r.bytes; doc = d; opcoes(d.numPages); q("#tPag").value = String(base.paginaAssinatura || 0); mostrar();
    } catch(e){ registrarErro("termo atual", e); if (minha === vez) err("Não foi possível abrir o PDF atual. Escolha o arquivo de novo."); }
  };
  if (base){ q("#tNome").value = base.nome; carregarBase(); }
  if (janela) janela.d._mudou = () => !!pos;   // o lugar da assinatura marcado na página também conta como mudança

  q("#tArq").onchange = async e => {
    const f = e.target.files[0], minha = ++vez; bytes = doc = pos = null; trocou = false;
    q("#tPag").innerHTML = OP_REGISTRO; q("#tPag").disabled = true; q("#tInfo").textContent = ""; err("");
    el.innerHTML = '<p class="vazio">Escolha um arquivo PDF.</p>';
    if (!f) return base ? carregarBase() : undefined;
    if (f.size > PDF_MAX_MB * 1048576) return err(`O arquivo tem mais de ${PDF_MAX_MB} MB. Reduza o PDF e tente de novo.`);
    const b = new Uint8Array(await f.arrayBuffer());
    if (String.fromCharCode(...b.subarray(0, 5)) !== "%PDF-") return err("Este arquivo não é um PDF.");
    let d;
    try { await PDFLib.PDFDocument.load(b); d = await abrirPdfJs(b); }
    catch(x){ registrarErro("leitura do PDF", x); return err("Não foi possível ler este PDF. Verifique se ele não tem senha e se há internet."); }
    if (minha !== vez || !naTela()) return;
    bytes = b; doc = d; trocou = !!base;
    if (!q("#tNome").value) q("#tNome").value = f.name.replace(/\.pdf$/i, "").slice(0, 120);
    opcoes(d.numPages);
    mostrar();
  };
  q("#tPag").onchange = mostrar;
  q("#tOk").onclick = async () => {
    const nome = q("#tNome").value.trim(), pag = Number(q("#tPag").value), b = q("#tOk"), arq = bytes, lugar = pos, manter = manterLugar(), rotulo = b.textContent;
    if (!nome) return err("Informe o nome do termo.");
    if (!arq) return err(base ? "Aguarde o PDF carregar ou escolha o arquivo." : "Escolha o arquivo PDF.");
    if (pag && !lugar && !manter) return err("Clique na página para marcar o lugar da assinatura.");
    if (base && !trocou && !lugar && nome === base.nome && pag === (base.paginaAssinatura || 0)) return err("Nada mudou. Troque o nome, o arquivo ou o lugar da assinatura.");
    err(""); b.disabled = true; b.textContent = "Enviando…";
    const id = aleatorioHex(8), versao = base ? (base.versao || 1) + 1 : 1;
    const m = {nome, titulo: nome, paginas: doc.numPages, paginaAssinatura: pag, hash: await sha256(arq), ativo: base ? base.ativo !== false : true,
      criadoEm: TS(), criadoPor: String(perfil.nome).slice(0, 80), familia: base ? familiaDe(base) : id, versao};
    if (base) m.substitui = base.id;
    if (pag && lugar){   // gerarPdfAssinado mede a partir do topo da folha e começa a desenhar 6 pt acima de "top"
      const top = (await PDFLib.PDFDocument.load(arq)).getPages()[pag - 1].getHeight() - lugar.y + 6, z = v => Math.round(v * 10) / 10;
      m.quadro = {x0: z(lugar.x), top: z(top), x1: z(lugar.x + ASS_LARG), bottom: z(top + ASS_ALT - 6)};
    } else if (pag) m.quadro = Object.assign({}, base.quadro);
    const ups = Object.assign({["modelos/" + id]: m, ["modelosPdf/" + id]: {b64: bytesToB64(arq)}},
      eventoTermo(id, base ? "VERSAO" : "CRIADO", base ? `no lugar da versão ${base.versao || 1}` : ""));
    if (base){
      const rem = {em: TS(), tipo: "SUBSTITUIDO", novo: id};
      Object.assign(ups, eventoTermo(base.id, "SUBSTITUIDO", `trocado pela versão ${versao}`));
      if (base.padrao){ ups["config/geral/termoPadraoAtivo"] = false; ups["config/geral/termoPadraoRemovido"] = rem; }
      else { ups["modelos/" + base.id + "/ativo"] = false; ups["modelos/" + base.id + "/removido"] = rem; }
    }
    const feito = await salvarConfig(() => db.ref().update(ups), base ? `Versão ${versao} salva` : "Termo cadastrado", base ? `versão ${versao} de ${base.id}: ${nome}` : "novo: " + nome, "TERMO_SALVO", "Enviando o termo…");
    if (!naTela()) return;
    if (feito){ if (janela) janela.fechar(); else location.hash = "configuracoes/termos/cadastrados"; }
    else { b.disabled = false; b.textContent = rotulo; }
  };
}

/* ---------- Dados ---------- */
const LIMITE_TABELA = 300;
function periodoMs(de, ate){
  const a = Date.parse(de + "T00:00:00-03:00"), b = Date.parse(ate + "T23:59:59.999-03:00");
  if (!(b >= a)) throw new Error("Período inválido.");
  if ((b - a) / 864e5 > 400) throw new Error("Escolha um período de até 400 dias.");
  return [a, b];
}
const camposPeriodo = () => `<input type="date" id="xde" value="${somaDias(hojeISO(), -29)}" aria-label="De"><input type="date" id="xate" value="${hojeISO()}" aria-label="Até">`;
/* Cartões do topo: [status do filtro, rótulo, cor, ícone] */
const CARTOES_DADOS = [["", "Gerados", "tot", "file"], ["ASSINADO", "Assinados", "ok", "ok"], ["PENDENTE", "Pendentes", "pend", "relogio"], ["EXPIRADO", "Expirados", "exp", "ampulheta"], ["BLOQUEADO", "Bloqueados", "blq", "cadeado"], ["CANCELADO", "Cancelados", "can", "x"]];
const sufixoModelo = m => m.removido ? (m.removido.tipo === "SUBSTITUIDO" ? ` (versão ${m.versao || 1}, antiga)` : " (apagado)") : "";
function cfgDados(){
  const fixa = perfil.unidade !== "TODAS";
  $("#cfgCorpo").innerHTML = `
    <div class="filtros">${camposPeriodo()}
      <select id="xst" aria-label="Status"><option value="">Todos os status</option>${Object.keys(ROT_STATUS).map(s => `<option value="${s}">${NOME_STATUS[s]}</option>`).join("")}</select>
      ${fixa ? "" : `<select id="xun" aria-label="Unidade"><option value="">Todas as unidades</option>${UNIDADES.map(u => `<option value="${esc(u[0])}">${esc(u[0])} – ${esc(u[1])}</option>`).join("")}</select>`}
      <select id="xmod" aria-label="Termo"><option value="">Todos os termos</option>${todosModelos().map(m => `<option value="${esc(m.id)}">${esc((m.curto || m.nome) + sufixoModelo(m))}</option>`).join("")}</select>
      <input id="xbusca" placeholder="Pedido ou ID do documento" aria-label="Buscar por pedido ou ID">
      ${pode("planilha") ? `<button class="sec" id="xcsv">${ICON.dl} Baixar planilha (.csv)</button>` : ""}</div>
    <div class="cfg-nums" id="xnums"></div>
    <section class="card"><div id="xlista"><p class="vazio">Carregando…</p></div></section>`;
  const el = $("#xlista");
  let regs = [], vez = 0;
  const base = () => {   // tudo, menos o filtro de status
    const un = $("#xun") ? $("#xun").value : "", mod = $("#xmod").value, q = $("#xbusca").value.trim().toUpperCase();
    return regs.filter(t => (!un || t.publico.unidade === un) && (!mod || t.publico.modelo === mod) && (!q || String(t.publico.pedido).includes(q) || t.publico.id.includes(q)));
  };
  const filtrados = () => { const s = $("#xst").value; return base().filter(t => !s || statusReal(t.publico) === s); };
  const linha = t => {
    const p = t.publico;
    return `<tr data-token="${esc(t.token)}"><td><b>${esc(p.pedido || "Sem nº")}</b><br><small>${esc(p.id)}</small></td><td>${esc(nomeModelo(p.modelo))}</td><td>${esc(nomeUnidade(p.unidade))}</td>
      <td class="nw">${esc(fmt(p.criadoEm))}<br><small>${esc(t.criadoPor ? t.criadoPor.nome : "")}</small></td><td class="nw">${esc(fmt(t.abertoEm))}</td><td>${statusTermo(t)}</td><td>${acoesTermo(t)}</td></tr>`;
  };
  const desenhar = () => {
    const b = base(), l = filtrados(), qt = s => b.filter(t => statusReal(t.publico) === s).length, f = $("#xst").value;
    $("#xnums").innerHTML = CARTOES_DADOS.map(([st, rot, cor, ic]) => { const v = st ? qt(st) : b.length;
      return `<button type="button" class="kpi2 livre ${cor}" data-st="${st}" aria-pressed="${f === st}" title="${st ? "Mostrar só os " + rot.toLowerCase() : "Mostrar todos"}">
        <span class="kpi2-ic" aria-hidden="true">${ICON[ic]}</span><span class="kpi2-n">${num(v)}</span><span class="kpi2-r">${rot}</span>
        <span class="kpi2-p">${st ? (b.length ? pct(v / b.length) : "0%") + " do total" : "no período"}</span></button>`; }).join("");
    el.innerHTML = !l.length ? '<p class="vazio">Nenhum termo neste filtro.</p>'
      : `<div class="tbw"><table class="tb"><thead><tr><th>Pedido</th><th>Termo</th><th>Unidade</th><th>Gerado</th><th>Aberto</th><th>Status</th><th>Ações</th></tr></thead><tbody>${l.slice(0, LIMITE_TABELA).map(linha).join("")}</tbody></table></div>`
      + (l.length > LIMITE_TABELA ? `<p class="hint">Mostrando ${LIMITE_TABELA} de ${num(l.length)}. A planilha traz todos.</p>` : "");
  };
  const carregar = async () => {
    const minha = ++vez, vale = () => minha === vez && $("#xlista") === el; el.classList.add("carregando");
    try {
      const [de, ate] = periodoMs($("#xde").value, $("#xate").value), ref = db.ref("termos"), un = perfil.unidade;
      const snap = await (fixa ? ref.orderByChild("uc").startAt(un + "_" + de).endAt(un + "_" + ate) : ref.orderByChild("publico/criadoEm").startAt(de).endAt(ate)).once("value");
      if (!vale()) return;
      regs = []; snap.forEach(c => { const v = c.val(); if (v && v.publico) regs.push(Object.assign({token: c.key}, v)); });
      regs.sort((a, b) => b.publico.criadoEm - a.publico.criadoEm); desenhar();
    } catch(e){ if (vale()){ regs = []; $("#xnums").innerHTML = ""; el.innerHTML = `<p class="vazio erro">${esc(msgErro(e))}</p>`; } }
    if (vale()) el.classList.remove("carregando");
  };
  $("#xde").onchange = $("#xate").onchange = carregar;
  ["#xst", "#xun", "#xmod"].forEach(s => { if ($(s)) $(s).onchange = desenhar; });
  $("#xbusca").oninput = desenhar;
  $("#xnums").onclick = e => { const c = e.target.closest("[data-st]"); if (!c) return; $("#xst").value = c.dataset.st; desenhar(); };
  if ($("#xcsv")) $("#xcsv").onclick = () => {
    const nome = `Termos ${$("#xde").value} a ${$("#xate").value}.csv`, l = filtrados();
    baixarCsv(nome,
      ["Documento", "Pedido", "Termo", "Unidade", "Status", "Gerado em", "Gerado por", "Aberto em", "Expira em", "Assinado em", "Cancelado em", "Cancelado por"],
      l.map(t => { const p = t.publico, c = t.cancelamento || {}; return [p.id, p.pedido, nomeModelo(p.modelo), nomeUnidade(p.unidade), statusReal(p), fmt(p.criadoEm), t.criadoPor ? t.criadoPor.nome : "", fmt(t.abertoEm), fmt(p.expiraEm), fmt(p.assinadoEm), fmt(c.em), c.nome || ""]; }));
    auditar("PLANILHA_BAIXADA", {}, `${nome} · ${l.length} ${l.length === 1 ? "linha" : "linhas"}`);   // fica na atividade de quem baixou
  };
  el.onclick = e => acaoTermo(e, regs, carregar);
  carregar();
}
const ROT_EVENTO = {LOGIN: "Entrou no sistema", SAIU: "Saiu do sistema", LINK_GERADO: "Link gerado", MENSAGEM_COPIADA: "Mensagem copiada", LINK_ABERTO: "Link aberto pelo paciente", ASSINADO: "Termo assinado", LINK_CANCELADO: "Link cancelado", PDF_BAIXADO: "PDF baixado", PLANILHA_BAIXADA: "Planilha baixada", SENHA_ALTERADA: "Senha alterada", USUARIO_SALVO: "Usuário alterado", CONFIG_SALVA: "Configuração alterada", TERMO_SALVO: "Cadastro de termo"};
function cfgHistorico(){
  $("#cfgCorpo").innerHTML = `<div class="filtros">${camposPeriodo()}<select id="xev" aria-label="Evento"><option value="">Todos os eventos</option>${Object.entries(ROT_EVENTO).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></div>
    <section class="card"><div id="xlista"><p class="vazio">Carregando…</p></div></section>`;
  const el = $("#xlista");
  let evs = [], vez = 0;
  const desenhar = () => {
    const f = $("#xev").value, l = evs.filter(x => !f || x.evento === f);
    el.innerHTML = !l.length ? '<p class="vazio">Nenhum evento neste filtro.</p>'
      : tabela(["Quando", "Evento", "Quem", "Pedido", "Unidade", "Detalhe"], l.slice(0, LIMITE_TABELA).map(x => [fmtS(x.em), ROT_EVENTO[x.evento] || x.evento, x.nome, x.pedido || "—", x.unidade ? nomeUnidade(x.unidade) : "—", x.detalhe]))
      + (l.length > LIMITE_TABELA ? `<p class="hint">Mostrando os ${LIMITE_TABELA} mais recentes de ${num(l.length)}. Reduza o período para ver os demais.</p>` : "");
  };
  const carregar = async () => {
    const minha = ++vez, vale = () => minha === vez && $("#xlista") === el;
    try {
      const [de, ate] = periodoMs($("#xde").value, $("#xate").value), snap = await db.ref("auditoria").orderByChild("em").startAt(de).endAt(ate).once("value");
      if (!vale()) return;
      evs = []; snap.forEach(c => { evs.push(c.val()); }); evs.sort((a, b) => b.em - a.em); desenhar();
    } catch(e){ if (vale()) el.innerHTML = `<p class="vazio erro">${esc(msgErro(e))}</p>`; }
  };
  $("#xde").onchange = $("#xate").onchange = carregar; $("#xev").onchange = desenhar;
  carregar();
}
function baixarCsv(nome, cab, linhas){
  const cel = v => { v = String(v == null ? "" : v); if (/^[=+\-@\t]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };   // ' evita que o Excel execute fórmulas
  baixarArquivo("\ufeff" + [cab].concat(linhas).map(l => l.map(cel).join(";")).join("\r\n"), nome, "text/csv;charset=utf-8");
}

/* ---------- Aba Dashboard ---------- */
/* =====================================================
   DASHBOARD
   Cores conferidas com o validador de paletas (daltonismo, visão normal e contraste):
   - situação: as mesmas cores das etiquetas do sistema (Assinado, Pendente, Expirado, Cancelado);
   - "Gerados": azul-claro da identidade LAMIC;
   - tempo até assinar: uma só cor, do claro ao escuro (faixas em ordem);
   - horários: uma só cor, mais escuro = mais links.
   Todo gráfico tem a sua tabela ("Ver tabela") e mostra os valores ao passar o mouse ou com o teclado.
   ===================================================== */
const COR = {ger: "#3897BB", ass: "#15803D", pend: "#1D4ED8", exp: "#5B6472", can: "#B42318", grade: "#e7e7e7", eixo: "#c2c2c2", fraco: "#c4cad6",
  tempo: ["#84b9f3", "#519ced", "#257de0", "#1b64be", "#0f4a96"],
  calor: ["#eef1f6", "#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#0f4a96"]};
const ST_DASH = [["assinados", "Assinados", COR.ass], ["pendentes", "Pendentes", COR.pend], ["expirados", "Expirados ou bloqueados", COR.exp], ["cancelados", "Cancelados", COR.can]];
const FAIXAS_TEMPO = [[5, "Até 5 min"], [15, "5 a 15 min"], [30, "15 a 30 min"], [60, "30 a 60 min"], [Infinity, "Mais de 1 h"]];   // "mais de 1 h": links antigos, de 24 h
const SEMANA = [[1, "Seg", "Segunda"], [2, "Ter", "Terça"], [3, "Qua", "Quarta"], [4, "Qui", "Quinta"], [5, "Sex", "Sexta"], [6, "Sáb", "Sábado"], [0, "Dom", "Domingo"]];
const pct0 = n => Math.round(n * 100) + "%";
let filtroDash = null, dadosDash = null, dicasDash = [];

function telaDashboard(){
  const fixa = perfil.unidade !== "TODAS";
  if (!filtroDash) filtroDash = {preset: "30", de: somaDias(hojeISO(), -29), ate: hojeISO(), unidade: fixa ? perfil.unidade : "TODAS"};
  $("#conteudo").innerHTML = `
    <div class="cfg-top"><h1>Dashboard</h1><p>Acompanhamento dos termos gerados e assinados${fixa ? " · " + esc(nomeUnidade(perfil.unidade)) : ""}</p></div>
    <div class="cfg dsh">
      <div class="filtros dash">
        <select id="dper" aria-label="Período">
          <option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option><option value="90">Últimos 90 dias</option>
          <option value="mes">Este mês</option><option value="custom">Personalizado…</option></select>
        <span id="dcustom" hidden><input type="date" id="dde" aria-label="De"> <input type="date" id="date" aria-label="Até"></span>
        <select id="dun" aria-label="Unidade" ${fixa ? "disabled" : ""}><option value="TODAS">Todas as unidades</option>${UNIDADES.map(x => `<option value="${x[0]}">${x[0]} – ${esc(x[1])}</option>`).join("")}</select>
        <button class="sec" id="dref">${ICON.ref} Atualizar</button>
        <small id="dupd"></small>
      </div>
      <div id="dash"><p class="vazio">Carregando…</p></div>
    </div>`;
  $("#dper").value = filtroDash.preset; $("#dun").value = filtroDash.unidade;
  $("#dde").value = filtroDash.de; $("#date").value = filtroDash.ate; $("#dcustom").hidden = filtroDash.preset !== "custom";
  const aplicar = () => {
    const p = $("#dper").value, hoje = hojeISO();
    filtroDash.preset = p; filtroDash.unidade = $("#dun").value;
    if (p === "custom"){ filtroDash.de = $("#dde").value || filtroDash.de; filtroDash.ate = $("#date").value || filtroDash.ate; }
    else if (p === "mes"){ filtroDash.de = hoje.slice(0, 8) + "01"; filtroDash.ate = hoje; }
    else { filtroDash.de = somaDias(hoje, -(Number(p) - 1)); filtroDash.ate = hoje; }
    $("#dcustom").hidden = p !== "custom"; $("#dde").value = filtroDash.de; $("#date").value = filtroDash.ate;
    carregarDash();
  };
  ["#dper", "#dun", "#dde", "#date"].forEach(s => $(s).onchange = aplicar);
  $("#dref").onclick = aplicar;
  const raiz = $("#dash");
  raiz.addEventListener("click", e => {   // "Ver tabela" / "Ver gráfico" de cada cartão
    const b = e.target.closest("[data-vt]"); if (!b) return;
    const k = b.dataset.vt, g = $(`[data-graf="${k}"]`, raiz), t = $(`[data-tab="${k}"]`, raiz), tabela = t.hidden;
    t.hidden = !tabela; g.hidden = tabela; b.textContent = tabela ? "Ver gráfico" : "Ver tabela"; b.setAttribute("aria-expanded", tabela);
    if (!tabela) redesenharDash();
  });
  ligarDicasDash(raiz);
  carregarDash();
}

async function carregarDash(){
  const el = $("#dash"); if (!el) return;
  el.classList.add("carregando");   // a tela anterior fica, mais clara, até chegar a nova
  try {
    const de = Date.parse(filtroDash.de + "T00:00:00-03:00"), ate = Date.parse(filtroDash.ate + "T23:59:59.999-03:00");
    if (!(ate >= de)) throw new Error("Período inválido.");
    if ((ate - de) / 864e5 > 400) throw new Error("Escolha um período de até 400 dias.");
    const un = perfil.unidade !== "TODAS" ? perfil.unidade : filtroDash.unidade, ref = db.ref("termos");
    const q = perfil.unidade === "TODAS"
      ? ref.orderByChild("publico/criadoEm").startAt(de).endAt(ate)
      : ref.orderByChild("uc").startAt(un + "_" + de).endAt(un + "_" + ate);
    const snap = await q.once("value");
    const regs = []; snap.forEach(c => { const v = c.val(); if (v && v.publico && (un === "TODAS" || v.publico.unidade === un)) regs.push(v); });
    const d = calcularDash(regs, de, ate);
    if (!$("#dash")) return;
    dadosDash = d; desenharDash(d);
    $("#dupd").textContent = "Atualizado às " + fmtHora(Date.now());
  } catch(e){ el.innerHTML = `<p class="vazio erro">${esc(msgErro(e))}</p>`; }
  finally { if ($("#dash")) $("#dash").classList.remove("carregando"); fimCarga(); }
}

function calcularDash(regs, de, ate){
  const diaDe = ms => new Date(ms - 3 * 36e5).toISOString().slice(0, 10);   // dia em UTC-3
  const dias = {}, chaves = [];
  for (let d = de; d <= ate; d += 864e5){ const k = diaDe(d); if (!dias[k]){ dias[k] = {dia: k, gerados: 0, assinados: 0}; chaves.push(k); } }
  const tot = {gerados: 0, assinados: 0, pendentes: 0, expirados: 0, bloqueados: 0, cancelados: 0};   // expirados inclui os bloqueados
  const porUnidade = {}, porAtendente = {}, tempos = [], pendentes = [], agora = agoraServidor();
  const calor = Array.from({length: 7}, () => Array(24).fill(0));   // [dia da semana][hora], em UTC-3
  regs.forEach(r => {
    const p = r.publico, st = statusReal(p), un = p.unidade, br = new Date(p.criadoEm - 3 * 36e5);
    tot.gerados++; calor[br.getUTCDay()][br.getUTCHours()]++;
    if (dias[diaDe(p.criadoEm)]) dias[diaDe(p.criadoEm)].gerados++;
    if (p.assinadoEm && p.assinadoEm >= de && p.assinadoEm <= ate && dias[diaDe(p.assinadoEm)]) dias[diaDe(p.assinadoEm)].assinados++;
    const pu = porUnidade[un] || (porUnidade[un] = {unidade: un, gerados: 0, assinados: 0, pendentes: 0, expirados: 0, cancelados: 0});
    const nomeAt = r.criadoPor ? String(r.criadoPor.nome || "—") : "—", chaveAt = r.criadoPor ? r.criadoPor.uid || nomeAt : "—";
    const pa = porAtendente[chaveAt] || (porAtendente[chaveAt] = {atendente: nomeAt, gerados: 0, assinados: 0});
    pu.gerados++; pa.gerados++;
    if (st === "ASSINADO"){ tot.assinados++; pu.assinados++; pa.assinados++; if (p.assinadoEm) tempos.push(Math.max(0, (p.assinadoEm - p.criadoEm) / 60000)); }
    else if (st === "PENDENTE"){ tot.pendentes++; pu.pendentes++; pendentes.push({pedido: p.pedido, unidade: un, criadoEm: p.criadoEm, expiraEm: p.expiraEm, criadoPor: nomeAt}); }
    else if (st === "EXPIRADO" || st === "BLOQUEADO"){ tot.expirados++; pu.expirados++; if (st === "BLOQUEADO") tot.bloqueados++; }
    else if (st === "CANCELADO"){ tot.cancelados++; pu.cancelados++; }
  });
  tempos.sort((a, b) => a - b);
  const n = tempos.length, mediana = n ? (n % 2 ? tempos[(n - 1) / 2] : (tempos[n / 2 - 1] + tempos[n / 2]) / 2) : null;
  const faixas = FAIXAS_TEMPO.map(([, nome]) => ({nome, n: 0}));
  tempos.forEach(t => faixas[FAIXAS_TEMPO.findIndex(([lim]) => t <= lim)].n++);
  const validos = tot.gerados - tot.cancelados;
  pendentes.sort((a, b) => a.criadoEm - b.criadoEm);   // os mais antigos primeiro
  return {
    totais: tot, validos, taxaAssinatura: validos > 0 ? tot.assinados / validos : null, medianaMinutos: mediana,
    assinadosEm1h: n ? tempos.filter(t => t <= 60).length / n : null, tempoFaixas: faixas, calor,
    porDia: chaves.map(k => dias[k]),
    porUnidade: Object.values(porUnidade).sort((a, b) => b.gerados - a.gerados),
    porAtendente: Object.values(porAtendente).sort((a, b) => b.gerados - a.gerados || a.atendente.localeCompare(b.atendente)),
    pendentesAntigos: pendentes.slice(0, 10)
  };
}

/* Dica (tooltip) de cada marca: guarda o texto aqui e a marca leva só o número (data-d) */
const dica = (titulo, linhas) => (dicasDash.push({titulo, linhas}), dicasDash.length - 1);
function ligarDicasDash(raiz){
  const tip = () => $("#dtip", raiz);
  const mostrar = a => {
    const x = dicasDash[a.dataset.d], t = tip(); if (!x || !t) return;
    t.replaceChildren(criarEl("div", "th", x.titulo));
    x.linhas.forEach(([v, rot, cor]) => {   // valor em destaque; o nome vem depois
      const l = criarEl("div", "tr"); if (cor){ const k = criarEl("i", "lk"); k.style.background = cor; l.append(k); }
      l.append(criarEl("b", "", v), criarEl("span", "", rot)); t.append(l);
    });
    t.hidden = false; a.classList.add("ativo");
    const rb = raiz.getBoundingClientRect(), ab = a.getBoundingClientRect();
    let x0 = ab.left - rb.left + ab.width / 2 - t.offsetWidth / 2, y0 = ab.top - rb.top - t.offsetHeight - 8;
    if (y0 < 0) y0 = ab.bottom - rb.top + 8;
    t.style.left = Math.max(4, Math.min(rb.width - t.offsetWidth - 4, x0)) + "px"; t.style.top = y0 + "px";
  };
  const esconder = a => { if (a) a.classList.remove("ativo"); if (tip()) tip().hidden = true; };
  raiz.addEventListener("pointerover", e => { const a = e.target.closest("[data-d]"); if (a) mostrar(a); });
  raiz.addEventListener("pointerout", e => { const a = e.target.closest("[data-d]"); if (a && !a.contains(e.relatedTarget)) esconder(a); });
  raiz.addEventListener("focusin", e => { const a = e.target.closest("[data-d]"); if (a) mostrar(a); });
  raiz.addEventListener("focusout", e => { const a = e.target.closest("[data-d]"); if (a) esconder(a); });
  raiz.addEventListener("keydown", e => {   // mapa de horários: as setas andam pelas células
    const a = e.target.closest(".d-calor [data-d]"); if (!a) return;
    const mv = {ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0]}[e.key]; if (!mv) return;
    const prox = $(`.d-calor [data-l="${+a.dataset.l + mv[0]}"][data-c="${+a.dataset.c + mv[1]}"]`, raiz); if (!prox) return;
    e.preventDefault(); a.tabIndex = -1; prox.tabIndex = 0; prox.focus();
  });
}
function criarEl(tag, classe, texto){ const e = document.createElement(tag); if (classe) e.className = classe; if (texto != null) e.textContent = texto; return e; }

function desenharDash(d){
  const t = d.totais, el = $("#dash"), tx = d.taxaAssinatura; dicasDash = [];
  const tile = (ic, cor, rot, val, sub, extra = "") => `<section class="card d-tile"><div class="d-tile-c"><span class="d-ic" style="--c:${cor}" aria-hidden="true">${ICON[ic]}</span><p class="d-rot">${rot}</p></div>
    <p class="d-val">${val}</p><p class="d-sub">${sub}</p>${extra}</section>`;
  const cab = (id, titulo, sub, tabela = true) => `<div class="d-cab"><div><h2>${titulo}</h2><p class="d-sub">${sub}</p></div>${tabela ? `<button type="button" class="linkbtn2" data-vt="${id}" aria-expanded="false">Ver tabela</button>` : ""}</div>`;
  const legStatus = `<div class="leg">${ST_DASH.map(([, n, c]) => `<span><i class="sw" style="background:${c}"></i>${n}</span>`).join("")}</div>`;
  const nt = d.tempoFaixas.reduce((a, x) => a + x.n, 0);
  el.innerHTML = `
    <div class="d-topo">
      <section class="card d-hero">
        <div class="d-tile-c"><span class="d-ic" style="--c:${COR.ass}" aria-hidden="true">${ICON.chart}</span><p class="d-rot">Taxa de assinatura</p></div>
        <p class="d-heroval">${tx == null ? "—" : pct(tx)}</p>
        <div class="d-meter" role="img" aria-label="${tx == null ? "Sem links válidos no período" : pct(tx) + " dos links válidos foram assinados"}"><i style="width:${tx == null ? 0 : (tx * 100).toFixed(1)}%"></i></div>
        <div class="d-hero-pe"><div><b>${num(t.assinados)}</b><span>assinados</span></div><div><b>${num(d.validos - t.assinados)}</b><span>sem assinatura</span></div><div><b>${num(d.validos)}</b><span>links válidos</span></div></div>
        <p class="d-sub">Links cancelados não entram na conta.</p>
      </section>
      <div class="d-tiles">
        ${tile("file", COR.ger, "Links gerados", num(t.gerados), "no período", '<div class="d-spark" id="dspark"></div>')}
        ${tile("relogio", COR.pend, "Pendentes", num(t.pendentes), "aguardando o paciente")}
        ${tile("ampulheta", COR.exp, "Encerrados sem assinar", num(t.expirados + t.cancelados), `${num(t.expirados - t.bloqueados)} expirados · ${num(t.bloqueados)} bloqueados · ${num(t.cancelados)} cancelados`)}
        ${tile("ok", COR.ass, "Tempo até assinar", duracao(d.medianaMinutos), d.assinadosEm1h == null ? "mediana" : `mediana · ${pct(d.assinadosEm1h)} em até 1 h`)}
      </div>
    </div>
    <section class="card d-card">
      ${cab("dia", "Links gerados e assinados por dia", "Quantos links foram gerados e quantos termos foram assinados em cada dia")}
      <div class="leg"><span><i class="lk" style="background:${COR.ger}"></i>Gerados</span><span><i class="lk" style="background:${COR.ass}"></i>Assinados</span></div>
      <div class="chart" id="gdia" data-graf="dia"></div>
      <div data-tab="dia" hidden>${tabela(["Dia", "Gerados", "Assinados"], d.porDia.map(x => [diaCurto(x.dia), num(x.gerados), num(x.assinados)]), [1, 2])}</div>
    </section>
    <div class="cols2">
      <section class="card d-card">${cab("sit", "Situação dos links", "Como estão os links gerados no período")}
        <div data-graf="sit">${graficoSituacao(d)}</div>
        <div data-tab="sit" hidden>${tabela(["Situação", "Links", "% do total"], ST_DASH.map(([k, n]) => [n, num(t[k]), t.gerados ? pct(t[k] / t.gerados) : "—"]), [1, 2])}</div></section>
      <section class="card d-card">${cab("tempo", "Tempo até assinar", "Tempo entre gerar o link e o paciente assinar")}
        <div data-graf="tempo">${graficoTempo(d)}</div>
        <div data-tab="tempo" hidden>${tabela(["Tempo até assinar", "Termos", "% dos assinados"], d.tempoFaixas.map(x => [x.nome, num(x.n), nt ? pct(x.n / nt) : "—"]), [1, 2])}</div></section>
    </div>
    <div class="cols2">
      <section class="card d-card">${cab("un", "Por unidade", "Links gerados em cada unidade, pela situação")}${legStatus}
        <div data-graf="un">${graficoUnidades(d)}</div>
        <div data-tab="un" hidden>${tabela(["Unidade", "Gerados", "Assinados", "Pendentes", "Expirados ou bloqueados", "Cancelados", "% assinados"], d.porUnidade.map(x => { const v = x.gerados - x.cancelados;
          return [nomeUnidade(x.unidade), num(x.gerados), num(x.assinados), num(x.pendentes), num(x.expirados), num(x.cancelados), v > 0 ? pct(x.assinados / v) : "—"]; }), [1, 2, 3, 4, 5, 6])}</div></section>
      <section class="card d-card">${cab("at", "Por colaborador", "Quem mais gerou links no período")}
        <div data-graf="at">${graficoAtendentes(d)}</div>
        <div data-tab="at" hidden>${tabela(["Colaborador", "Gerados", "Assinados", "% assinados"], d.porAtendente.map(a => [a.atendente, num(a.gerados), num(a.assinados), a.gerados ? pct(a.assinados / a.gerados) : "—"]), [1, 2, 3])}</div></section>
    </div>
    <div class="cols2">
      <section class="card d-card">${cab("hr", "Horários de movimento", "Links gerados por dia da semana e hora do dia")}${graficoHorarios(d)}</section>
      <section class="card d-card">${cab("pend", "Pendentes mais antigos", "Links que o paciente ainda não assinou", false)}
        ${d.pendentesAntigos.length
          ? tabela(["Pedido", "Unidade", "Gerado", "Vence em"], d.pendentesAntigos.map(p => [`<b>${esc(p.pedido || "Sem nº")}</b>`, esc(nomeUnidade(p.unidade)),
              `<span class="d-nw">${esc(fmt(p.criadoEm))}</span><small class="bloco">por ${esc(p.criadoPor)}</small>`, `<span class="d-nw">${esc(duracao(Math.max(0, (p.expiraEm - agoraServidor()) / 60000)))}</span>`]), [3], true)
          : '<p class="vazio">Nenhum link pendente.</p>'}</section>
    </div>
    <div class="tip d-tip" id="dtip" role="tooltip" hidden></div>`;
  redesenharDash();
}

/* O que depende da largura da tela: gráfico por dia, minigráfico e rótulos dentro da barra de situação */
function redesenharDash(){
  if (!dadosDash || !$("#gdia")) return;
  graficoDia($("#gdia"), dadosDash.porDia);
  minigrafico($("#dspark"), dadosDash.porDia.map(x => x.gerados));
  document.querySelectorAll(".d-seg i").forEach(b => { const s = b.querySelector("span"); if (s){ s.hidden = false; s.hidden = s.scrollWidth + 14 > b.clientWidth; } });   // rótulo que não cabe vai para a dica e a tabela
}

/* Minigráfico do cartão "Links gerados": linha discreta, o último dia em destaque */
function minigrafico(el, v){
  if (!el) return;
  const W = Math.max(120, el.clientWidth || 200), H = 34, n = v.length, max = Math.max(1, ...v);
  const X = i => n <= 1 ? W / 2 : 4 + i * (W - 8) / (n - 1), Y = x => H - 4 - x / max * (H - 10);
  el.innerHTML = n ? `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" aria-hidden="true"><path d="${v.map((x, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(x).toFixed(1)).join(" ")}" fill="none" stroke="${COR.fraco}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${X(n - 1).toFixed(1)}" cy="${Y(v[n - 1]).toFixed(1)}" r="4" fill="${COR.ger}" stroke="#fff" stroke-width="2"/></svg>` : "";
}

/* Situação: uma barra alta dividida nas 4 situações, com a porcentagem dentro quando cabe */
function graficoSituacao(d){
  const t = d.totais; if (!t.gerados) return '<p class="vazio">Nenhum link no período.</p>';
  const partes = ST_DASH.filter(([k]) => t[k]);
  return `<div class="d-seg" role="group" aria-label="Situação dos ${num(t.gerados)} links">${partes.map(([k, nome, cor]) => { const s = t[k] / t.gerados;
      return `<i style="flex:${t[k]};background:${cor}" tabindex="0" aria-label="${nome}: ${num(t[k])} links, ${pct(s)}" data-d="${dica(nome, [[num(t[k]), "links", cor], [pct(s), "do total"]])}"><span>${pct0(s)}</span></i>`; }).join("")}</div>
    <ul class="d-leg">${ST_DASH.map(([k, nome, cor]) => `<li><i class="sw" style="background:${cor}"></i><span>${nome}</span><b>${num(t[k])}</b></li>`).join("")}</ul>
    <p class="d-nota">Pendentes ainda podem ser assinados até vencer, ${CONFIG.VALIDADE_MIN} minutos depois de gerados. Expirados inclui os links encerrados por tentativas erradas.</p>`;
}

/* Tempo até assinar: colunas por faixa de tempo, número em cima de cada coluna */
function graficoTempo(d){
  const f = d.tempoFaixas, tot = f.reduce((a, x) => a + x.n, 0); if (!tot) return '<p class="vazio">Nenhum termo assinado no período.</p>';
  const max = Math.max(...f.map(x => x.n));
  return `<div class="d-cols" role="group" aria-label="Termos assinados por tempo até assinar">${f.map((x, i) => `<div class="d-col">
      <div class="d-col-a"><b>${num(x.n)}</b>${x.n ? `<i style="height:${Math.max(3, Math.round(x.n / max * 130))}px;background:${COR.tempo[i]}" tabindex="0" aria-label="${x.nome}: ${num(x.n)} termos, ${pct(x.n / tot)}" data-d="${dica(x.nome, [[num(x.n), "termos assinados", COR.tempo[i]], [pct(x.n / tot), "dos assinados"]])}"></i>` : ""}</div>
      <span>${x.nome}</span></div>`).join("")}</div>
    <p class="d-nota">Mediana: <b>${duracao(d.medianaMinutos)}</b>${d.assinadosEm1h == null ? "" : ` · ${pct(d.assinadosEm1h)} assinaram em até 1 hora`}</p>`;
}

/* Barras horizontais: o nome em cima à esquerda, a barra e o total no fim dela */
function barrasH(itens, max){
  return `<ul class="d-hbar">${itens.map(x => `<li><div class="d-hb-n"><span>${x.nome}</span><small>${x.nota}</small></div>
    <div class="d-hb-t"><div class="d-hb-s" style="flex-basis:calc((100% - 52px) * ${(x.total / max).toFixed(4)})">${x.partes}</div><b>${num(x.total)}</b></div></li>`).join("")}</ul>`;
}
function graficoUnidades(d){
  if (!d.porUnidade.length) return '<p class="vazio">Nenhum link no período.</p>';
  const max = Math.max(...d.porUnidade.map(x => x.gerados));
  return barrasH(d.porUnidade.map(x => { const v = x.gerados - x.cancelados, nome = nomeUnidade(x.unidade);
    return {nome: esc(nome), nota: v > 0 ? pct(x.assinados / v) + " assinados" : "—", total: x.gerados,
      partes: ST_DASH.filter(([k]) => x[k]).map(([k, n, cor]) => `<i style="flex:${x[k]};background:${cor}" tabindex="0" aria-label="${esc(nome)} – ${n}: ${num(x[k])}" data-d="${dica(nome, [[num(x[k]), n.toLowerCase(), cor], [pct(x[k] / x.gerados), "dos links da unidade"]])}"></i>`).join("")}; }), max);
}
function graficoAtendentes(d){
  const l = d.porAtendente.slice(0, 10); if (!l.length) return '<p class="vazio">Nenhum link no período.</p>';
  const max = Math.max(...l.map(x => x.gerados)), resto = d.porAtendente.length - l.length;
  return barrasH(l.map(a => ({nome: esc(a.atendente), nota: pct(a.assinados / a.gerados) + " assinados", total: a.gerados,
    partes: `<i style="flex:1;background:${COR.ger}" tabindex="0" aria-label="${esc(a.atendente)}: ${num(a.gerados)} gerados, ${num(a.assinados)} assinados" data-d="${dica(a.atendente, [[num(a.gerados), "links gerados", COR.ger], [num(a.assinados), "assinados"], [pct(a.assinados / a.gerados), "assinados"]])}"></i>`})), max)
    + (resto > 0 ? `<p class="d-nota">E mais ${resto} ${resto === 1 ? "pessoa" : "pessoas"}: veja todas em “Ver tabela”.</p>` : "");
}

/* Horários: grade dia da semana × hora; quanto mais escuro, mais links */
function graficoHorarios(d){
  const c = d.calor, max = Math.max(0, ...c.flat());
  let h0 = 7, h1 = 19; c.forEach(l => l.forEach((v, h) => { if (v){ h0 = Math.min(h0, h); h1 = Math.max(h1, h); } }));
  const horas = Array.from({length: h1 - h0 + 1}, (_, i) => h0 + i), hh = h => `${h}h às ${h + 1}h`;
  if (!max) return '<div data-graf="hr"><p class="vazio">Nenhum link no período.</p></div><div data-tab="hr" hidden></div>';
  const passo = v => v ? Math.ceil(v / max * 6) : 0;
  let pico = [0, 0, 0]; SEMANA.forEach(([dw, , nome]) => horas.forEach(h => { if (c[dw][h] > pico[0]) pico = [c[dw][h], nome, h]; }));
  return `<div data-graf="hr"><div class="d-calor" role="group" aria-label="Links por dia da semana e hora. Mais movimento: ${pico[1]}, ${hh(pico[2])}, ${num(pico[0])} links" style="--n:${horas.length}">
      <span></span>${horas.map(h => `<span class="d-cal-h">${h}h</span>`).join("")}
      ${SEMANA.map(([dw, curto, nome], l) => `<span class="d-cal-d">${curto}</span>${horas.map((h, ci) => { const v = c[dw][h];
        return `<i style="background:${COR.calor[passo(v)]}" tabindex="${l || ci ? -1 : 0}" data-l="${l}" data-c="${ci}" aria-label="${nome}, ${hh(h)}: ${num(v)} links" data-d="${dica(`${nome}, ${hh(h)}`, [[num(v), v === 1 ? "link gerado" : "links gerados", v ? COR.calor[passo(v)] : ""]])}"></i>`; }).join("")}`).join("")}
    </div>
    <div class="d-cal-esc"><span>Menos</span>${COR.calor.slice(1).map(x => `<i style="background:${x}"></i>`).join("")}<span>Mais</span><small>até ${num(max)} ${max === 1 ? "link" : "links"} por hora · use as setas para andar pela grade</small></div>
    <p class="d-nota">Mais movimento: <b>${pico[1]}, ${hh(pico[2])}</b> (${num(pico[0])} links no período).</p></div>
    <div data-tab="hr" hidden>${tabela(["Dia", ...horas.map(h => h + "h")], SEMANA.map(([dw, , nome]) => [nome, ...horas.map(h => num(c[dw][h]))]), horas.map((_, i) => i + 1))}</div>`;
}

function tabela(cab, linhas, numericas = [], html = false){
  const n = i => numericas.includes(i) ? ' class="n"' : "";
  return `<div class="tbw"><table class="tb"><thead><tr>${cab.map((c, i) => `<th${n(i)}>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${linhas.map(l => `<tr>${l.map((v, i) => `<td${n(i)}>${html ? v : esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

/* Gráfico de linhas (SVG): área clara sob "Gerados", ponto e valor no fim de cada linha, cruz de leitura e dica */
function graficoDia(el, dados){
  const series = [{k: "gerados", nome: "Gerados", cor: COR.ger}, {k: "assinados", nome: "Assinados", cor: COR.ass}];
  const W = Math.max(320, el.clientWidth || 760), H = 280, m = {t: 16, r: 118, b: 30, l: 40};
  const iw = W - m.l - m.r, ih = H - m.t - m.b, n = dados.length;
  if (!n){ el.innerHTML = '<p class="vazio">Nenhum dia no período.</p>'; return; }
  const max = Math.max(1, ...dados.map(d => Math.max(d.gerados, d.assinados)));
  const passo = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find(s => max / s <= 4) || Math.ceil(max / 4);
  const topo = Math.ceil(max / passo) * passo;
  const X = i => m.l + (n <= 1 ? iw / 2 : i * iw / (n - 1)), Y = v => m.t + ih - v / topo * ih;
  const caminho = k => dados.map((d, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(d[k]).toFixed(1)).join(" ");
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Links gerados e assinados por dia. Use Ver tabela para ler todos os valores.">`;
  for (let v = 0; v <= topo; v += passo){
    s += `<line x1="${m.l}" x2="${W - m.r + 8}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v ? COR.grade : COR.eixo}" stroke-width="1"/>`;
    s += `<text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end" class="tk">${v}</text>`;
  }
  const qtdRot = Math.min(n, Math.max(2, Math.floor(iw / 70)));
  for (let j = 0; j < qtdRot; j++){ const i = Math.round(j * (n - 1) / Math.max(1, qtdRot - 1)); s += `<text x="${X(i)}" y="${H - 8}" text-anchor="middle" class="tk">${diaCurto(dados[i].dia)}</text>`; }
  s += `<path d="${caminho("gerados")} L${X(n - 1).toFixed(1)} ${Y(0)} L${X(0).toFixed(1)} ${Y(0)} Z" fill="${COR.ger}" fill-opacity=".1"/>`;
  series.forEach(se => { s += `<path d="${caminho(se.k)}" fill="none" stroke="${se.cor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`; });
  /* Fim de cada linha: ponto, valor e nome. Se os dois ficarem colados, os rótulos se afastam e um traço liga cada um ao seu ponto */
  const fins = series.map(se => ({se, v: dados[n - 1][se.k], yp: Y(dados[n - 1][se.k])})).map(f => Object.assign(f, {y: f.yp}));
  fins.sort((a, b) => a.yp - b.yp);
  if (fins[1].y - fins[0].y < 18){ const meio = (fins[0].yp + fins[1].yp) / 2; fins[0].y = meio - 9; fins[1].y = meio + 9; }
  fins.forEach(f => {
    const xl = X(n - 1) + 14;
    if (Math.abs(f.y - f.yp) > 1) s += `<line x1="${X(n - 1) + 5}" y1="${f.yp}" x2="${xl - 3}" y2="${f.y}" stroke="${COR.eixo}" stroke-width="1"/>`;
    s += `<text x="${xl}" y="${f.y + 4}" class="dl"><tspan class="dv">${num(f.v)}</tspan> ${f.se.nome}</text>`;
  });
  series.forEach(se => { s += `<circle cx="${X(n - 1)}" cy="${Y(dados[n - 1][se.k])}" r="4" fill="${se.cor}" stroke="#fff" stroke-width="2"/>`; });
  s += `<g id="xh" style="display:none"><line id="xhl" y1="${m.t}" y2="${m.t + ih}" stroke="#9c9c9c" stroke-width="1"/>${series.map(se => `<circle class="xhd" r="4.5" fill="${se.cor}" stroke="#fff" stroke-width="2"/>`).join("")}</g>`;
  s += `<rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" tabindex="0" id="xhr" aria-label="Use as setas para ver cada dia"/></svg><div class="tip" id="tip" hidden></div>`;
  el.innerHTML = s;

  const g = $("#xh", el), linha = $("#xhl", el), pts = el.querySelectorAll(".xhd"), tip = $("#tip", el), r = $("#xhr", el);
  let atual = -1;
  const mostrar = i => {
    atual = Math.max(0, Math.min(n - 1, i)); const d = dados[atual], x = X(atual);
    g.style.display = ""; linha.setAttribute("x1", x); linha.setAttribute("x2", x);
    series.forEach((se, k) => { pts[k].setAttribute("cx", x); pts[k].setAttribute("cy", Y(d[se.k])); });
    tip.replaceChildren(criarEl("div", "th", new Date(d.dia + "T12:00:00-03:00").toLocaleDateString("pt-BR", {weekday: "short", day: "2-digit", month: "2-digit"})));
    series.forEach(se => { const row = criarEl("div", "tr"), k = criarEl("i", "lk"); k.style.background = se.cor; row.append(k, criarEl("b", "", num(d[se.k])), criarEl("span", "", se.nome)); tip.appendChild(row); });
    tip.hidden = false;
    const caixa = el.getBoundingClientRect(), px = x / W * caixa.width;
    tip.style.left = Math.min(caixa.width - tip.offsetWidth - 4, Math.max(4, px + 12)) + "px"; tip.style.top = "8px";
  };
  const esconder = () => { g.style.display = "none"; tip.hidden = true; };
  r.addEventListener("pointermove", e => { const b = el.querySelector("svg").getBoundingClientRect(); const x = (e.clientX - b.left) / b.width * W; mostrar(n <= 1 ? 0 : Math.round((x - m.l) / iw * (n - 1))); });
  r.addEventListener("pointerleave", esconder);
  r.addEventListener("focus", () => mostrar(atual < 0 ? n - 1 : atual));
  r.addEventListener("blur", esconder);
  r.addEventListener("keydown", e => { if (e.key === "ArrowLeft"){ mostrar(atual - 1); e.preventDefault(); } if (e.key === "ArrowRight"){ mostrar(atual + 1); e.preventDefault(); } });
}
addEventListener("resize", () => { clearTimeout(window._rz); window._rz = setTimeout(redesenharDash, 200); });


/* Em telas pequenas o CSS mostra cada linha de tabela como cartão; aqui cada célula recebe o título da sua coluna */
new MutationObserver(() => document.querySelectorAll("table.tb:not([data-rot])").forEach(t => {
  const cab = [...t.querySelectorAll("thead th")].map(x => x.textContent.trim()); t.dataset.rot = "1";
  t.querySelectorAll("tbody tr").forEach(tr => [...tr.children].forEach((td, i) => { if (cab[i]) td.dataset.r = cab[i]; }));
})).observe(document.body, {childList: true, subtree: true});

/* ================== Início ================== */
iniciarSidebar();
firebaseOk = iniciarFirebase();
if (firebaseOk) auth.setPersistence(firebase.auth.Auth.Persistence.SESSION).catch(e => registrarErro("sessão", e)).then(() => auth.onAuthStateChanged(aoMudarLogin));   // fechar o navegador encerra a sessão
rota();
