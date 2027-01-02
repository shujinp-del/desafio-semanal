import { initializeApp, getApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import {
  getFirestore,
  collection,
  addDoc,
  onSnapshot,
  getDocs,
  deleteDoc,
  doc,
  updateDoc,
  setDoc,
  getDoc,
  serverTimestamp,
  query,
  where,
  runTransaction
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
const firebaseConfig = {
  apiKey: "AIzaSyBrfxwL7BCUQSInVnP7Mx4jnmhNFazABfE",
  authDomain: "desafio-semanal.firebaseapp.com",
  projectId: "desafio-semanal",
  storageBucket: "desafio-semanal.firebasestorage.app",
  messagingSenderId: "948247090731",
  appId: "1:948247090731:web:fb36df17768ce636f07c6e"
};

const app = getApps().length
  ? getApp()
  : initializeApp(firebaseConfig);

const db = getFirestore(app);
const auth = getAuth(app);

let usuarioAtual = null;
let dadosUsuario = null;

let ranking = [];
let corridasFirebase = [];
let gastosFirebase = [];
let rankingMetas = [];
// SEG: documentos públicos mínimos do ranking (rankingPublico).
let rankingPublicoDocs = [];
let pararSincroniaPublico = null;
let assinaturaPublicoSEG = "";
let metaRecomendadaAtual = 0;
let metaConservadoraAtual = 0;
let metaDesafioAtual = 0;

let grafico;
let graficoLinha;

// ENXUGAR top 5 (itens 9+10): redesenhar só a tela aberta.
// Antes cada sincronização redesenhava umas 20 telas escondidas.
// Agora cada bloco sabe em que tela vive: se ela está aberta,
// desenha na hora; se não, fica marcado como pendente e desenha
// ao abrir, sem número velho. Pedidos repetidos no mesmo instante
// viram uma passada só. Funções puras para teste.
let telaAtualENXUGAR = "loginTela";
const pendentesENXUGAR = new Set();
let atualizarTudoAgendadoENXUGAR = false;
function deveDesenharAgoraENXUGAR(telaAtual, telasDoBloco) {
  return Array.isArray(telasDoBloco) && telasDoBloco.includes(telaAtual);
}
function juntarPedidosENXUGAR(atuais, novos) {
  return [...new Set([...(atuais || []), ...(novos || [])])];
}
// ENXUGAR top 5 (itens 11+12): cache em memória das cargas de
// gastos/custos/reservas/pagamentos. Reabrir tela reaproveita o
// que já carregou (5 min); salvar/editar/excluir força recarga,
// então nunca mostra gasto velho depois de salvar.
function cacheValidoENXUGAR(registro, uid, agora, validadeMs) {
  return !!(registro && registro.uid === uid && registro.carregado &&
    (agora - registro.em) < validadeMs);
}
const VALIDADE_CACHE_ENXUGAR = 5 * 60 * 1000;
const cargasENXUGAR = {
  gastos: { uid: "", em: 0, carregado: false, promessa: null },
  custos: { uid: "", em: 0, carregado: false, promessa: null },
  reservas: { uid: "", em: 0, carregado: false, promessa: null },
  pagamentos: { uid: "", em: 0, carregado: false, promessa: null }
};
// ENXUGAR top 5 (item 6): Chart.js só ao abrir o Gráfico, em
// versão fixa. Sem ele, a reserva em barras já mostra os números.
// ENXUGAR-FIX: pré-carrega em segundo plano depois do login
// (sem travar a abertura) e, se o primeiro endereço falhar,
// tenta um segundo. Linha e pizza têm que aparecer sempre;
// barras são só reserva enquanto baixa ou se a rede falhar.
let promessaChartENXUGAR = null;
function carregarChartJSENXUGAR() {
  if (typeof Chart !== "undefined") return Promise.resolve(true);
  if (promessaChartENXUGAR) return promessaChartENXUGAR;
  const enderecosChartENXUGAR = [
    "https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js",
    "https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js"
  ];
  promessaChartENXUGAR = new Promise(resolve => {
    const tentarEnderecoENXUGAR = indice => {
      if (indice >= enderecosChartENXUGAR.length) {
        promessaChartENXUGAR = null;
        resolve(false);
        return;
      }
      const scriptChart = document.createElement("script");
      scriptChart.src = enderecosChartENXUGAR[indice];
      scriptChart.onload = () => {
        if (typeof Chart !== "undefined") resolve(true);
        else tentarEnderecoENXUGAR(indice + 1);
      };
      scriptChart.onerror = () => tentarEnderecoENXUGAR(indice + 1);
      document.head.appendChild(scriptChart);
    };
    tentarEnderecoENXUGAR(0);
  });
  return promessaChartENXUGAR;
}
// ENXUGAR-FIX: baixa o Chart.js com calma depois que a Home
// já abriu, para ele já estar pronto ao abrir o Gráfico.
function preCarregarChartENXUGAR() {
  const baixar = () => { carregarChartJSENXUGAR(); };
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(baixar, { timeout: 3000 });
  } else {
    setTimeout(baixar, 1500);
  }
}
function blocosENXUGAR() {
  return {
    avisos: { telas: ["home"], desenhar: () => atualizarAvisosHome() },
    lider: { telas: ["home"], desenhar: () => atualizarLider() },
    assistente: { telas: ["home"], desenhar: () => atualizarAssistenteMMS() },
    metricas: { telas: ["home", "desafiosTela"], desenhar: () => atualizarMetricas() },
    inteligencia: { telas: ["home"], desenhar: () => atualizarInteligenciaHome() },
    ranking: { telas: ["rankingTela"], desenhar: () => atualizarRanking() },
    campeonato: { telas: ["rankingTela"], desenhar: () => atualizarCampeonatoSemana() },
    rankingMetas: { telas: ["rankingTela", "metasTela"], desenhar: () => atualizarRankingMetas() },
    hall: { telas: ["conquistasTela"], desenhar: () => atualizarHallFama() },
    recordes: { telas: ["conquistasTela", "historicoTela"], desenhar: () => atualizarRecordes() },
    grafico: { telas: ["graficoTela"], desenhar: () => { atualizarGrafico(); atualizarGraficoLinha(); } },
    historicoCards: { telas: ["historicoTela", "graficoTela"], desenhar: () => atualizarHistoricoMensalCards() },
    comparativo: { telas: ["historicoTela"], desenhar: () => atualizarComparativoMensal() },
    minhas: { telas: ["minhasTela"], desenhar: () => atualizarMinhasCorridas() },
    metas: { telas: ["metasTela"], desenhar: () => {
      atualizarMetas(); atualizarMetaReal(); atualizarMelhorDia();
      atualizarPiorDia();
      atualizarMetaInteligente();
    } },
    grupo: { telas: ["grupoTela"], desenhar: () => {
      if (grupoAtualGRUPOS) {
        desenharRankingGrupoGRUPOS(grupoAtualGRUPOS);
        desenharDesafioGrupoGRUPOS(grupoAtualGRUPOS);
      }
    } },
    gastos: { telas: ["gastosTela"], desenhar: () => atualizarGastos() },
    custos: { telas: ["gastosTela"], desenhar: () => atualizarCardCustosFixos() },
    reservas: { telas: ["gastosTela"], desenhar: () => atualizarReservasCarro() },
    pagamentos: { telas: ["gastosTela"], desenhar: () => renderizarHistoricoGastosGH() }
  };
}
function pedirAtualizacaoENXUGAR(chaves) {
  const blocos = blocosENXUGAR();
  for (const chave of juntarPedidosENXUGAR([], chaves)) {
    const bloco = blocos[chave];
    if (!bloco) continue;
    if (deveDesenharAgoraENXUGAR(telaAtualENXUGAR, bloco.telas)) {
      pendentesENXUGAR.delete(chave);
      try { bloco.desenhar(); }
      catch (erroBloco) {
        console.warn("ENXUGAR: bloco falhou:", chave, erroBloco);
      }
    } else {
      pendentesENXUGAR.add(chave);
    }
  }
}
function executarPendentesENXUGAR(tela) {
  telaAtualENXUGAR = tela;
  const blocos = blocosENXUGAR();
  for (const chave of [...pendentesENXUGAR]) {
    const bloco = blocos[chave];
    if (bloco && deveDesenharAgoraENXUGAR(tela, bloco.telas)) {
      pendentesENXUGAR.delete(chave);
      try { bloco.desenhar(); }
      catch (erroBloco) {
        console.warn("ENXUGAR: pendente falhou:", chave, erroBloco);
      }
    }
  }
}
function limparPendentesCobertosENXUGAR(chaves) {
  for (const chave of chaves || []) pendentesENXUGAR.delete(chave);
}

// GRAFICO-FIX: gráfico só nasce com a tela Gráfico visível e
// com largura real. Antes ele também era criado com a tela
// escondida (tamanho zero) a cada sincronização, e ao abrir a
// tela podia ficar em branco/sumir. Funções puras para teste.
function graficoDeveRenderizarGRAFICO(telaAtiva, larguraCanvas) {
  return telaAtiva === true && Number(larguraCanvas) > 0;
}
function estadoGraficoGRAFICO(quantidadeDados, total, temChart) {
  if (!temChart) return "sem-chart";
  if (!Number(quantidadeDados) || !(Number(total) > 0)) return "sem-dados";
  return "ok";
}
function telaGraficoVisivelGRAFICO(canvas) {
  const tela = document.getElementById("graficoTela");
  // ENXUGAR-FIX: a reserva em barras esconde a caixa do
  // canvas (largura zero). Medir só ela fazia o redesenho
  // desistir para sempre depois que o Chart.js chegava, e
  // linha/pizza nunca voltavam. Se a caixa está escondida
  // pela reserva, mede a tela: aberta e com largura, desenha
  // (o caminho "ok" reexibe a caixa antes de criar o gráfico).
  let largura = canvas
    ? (canvas.parentElement ? canvas.parentElement.clientWidth : canvas.clientWidth)
    : 0;
  if (!(largura > 0) && tela) largura = tela.clientWidth;
  return graficoDeveRenderizarGRAFICO(
    !!(tela && tela.classList.contains("ativa")),
    largura
  );
}
// GRAFICO-FIX2: reserva em barras (CSS) quando o Chart.js
// não carrega ou falha. O cartão nunca fica em branco nem
// some: mostra os mesmos números em barras simples.
// Funções puras para teste.
function barrasFallbackGRAFICO2(itens) {
  const limpos = (Array.isArray(itens) ? itens : []).map(item => ({
    rotulo: String((item && item.rotulo) || ""),
    valor: Math.max(0, Number(item && item.valor) || 0),
    texto: String((item && item.texto) || "")
  }));
  const maior = limpos.reduce((m, i) => Math.max(m, i.valor), 0);
  return limpos.map(item => ({
    ...item,
    percentual: maior > 0 ? Math.round((item.valor / maior) * 100) : 0
  }));
}
function escaparHtmlGRAFICO2(texto) {
  return String(texto || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#39;"
  }[c]));
}
function mostrarFallbackGraficoGRAFICO2(idFallback, canvas, itens) {
  const caixa = document.getElementById(idFallback);
  if (!caixa) return;
  const barras = barrasFallbackGRAFICO2(itens);
  caixa.innerHTML = barras.map(item =>
    '<div class="grafico-fallback-linha">' +
      '<span class="grafico-fallback-rotulo">' +
        escaparHtmlGRAFICO2(item.rotulo) + '</span>' +
      '<span class="grafico-fallback-trilho">' +
        '<span class="grafico-fallback-barra" style="width:' +
          item.percentual + '%"></span></span>' +
      '<strong class="grafico-fallback-valor">' +
        escaparHtmlGRAFICO2(item.texto) + '</strong>' +
    '</div>'
  ).join("");
  caixa.hidden = false;
  if (canvas && canvas.parentElement) {
    canvas.parentElement.hidden = true;
  }
}
function esconderFallbackGraficoGRAFICO2(idFallback, canvas) {
  const caixa = document.getElementById(idFallback);
  if (caixa) { caixa.hidden = true; caixa.innerHTML = ""; }
  if (canvas && canvas.parentElement) {
    canvas.parentElement.hidden = false;
  }
}
function mostrarAvisoGraficoGRAFICO(idAviso, mensagem) {
  const aviso = document.getElementById(idAviso);
  if (!aviso) return;
  aviso.hidden = false;
  aviso.innerText = mensagem;
}
function esconderAvisoGraficoGRAFICO(idAviso) {
  const aviso = document.getElementById(idAviso);
  if (!aviso) return;
  aviso.hidden = true;
  aviso.innerText = "";
}

/* =====================================================
   HISTÓRICO SEMANAL DOS GRÁFICOS
   ===================================================== */

let offsetSemanaGrafico = 0;

let rankingGraficoSemana = [];

let corridasGraficoSemana = [];

let semanaGraficoCarregada = false;

let editandoId = null;
let pararSincronia = null;
let editandoGastoId = null;
let periodoGastosAtual = "mes";

// GH: filtros próprios do histórico de gastos, independentes do
// período do resumo (periodoGastosAtual). Pagamentos de custos
// fixos confirmados ficam separados: aparecem no histórico só
// para consulta e nunca entram no total de gastos nem no lucro.
let filtroHistoricoGH = {
  periodo: "mes",
  categoria: "todas",
  busca: ""
};
let pagamentosCustosFixosFirebaseGH = [];
// GH: dono da lista acima, para nunca mostrar pagamento de
// outra conta se o usuário trocar de login sem recarregar.
let pagamentosCustosFixosUidGH = "";
let cargaPagamentosCustosFixosGH = 0;

// 23/12/2026: cronômetro Jornada MMS removido a pedido do Andre; o ganho por hora usa o horário de começo/fim informado no lançamento do dia. Dados históricos de jornadas no Firebase foram preservados, só não são mais exibidos.

function formatarMoeda(valor) {
  return Number(valor || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
}


/* =====================================================
   CORREÇÕES DA CÓPIA SEGURA (itens 1 a 12 da lista)
   Funções puras, para as contas ficarem claras e testáveis.
   ===================================================== */

// B10: valor vazio ou inválido vira 0, nunca NaN na tela.
function numeroSeguro(valor) {
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : 0;
}

// C13: ganho por hora pelo horário que começou e terminou o dia,
// sem cronômetro. Horários são opcionais: sem eles, nada muda.
function minutosDoHorario(horario) {
  const partes = String(horario || "").split(":");
  if (partes.length !== 2) return null;
  const hora = Number(partes[0]);
  const minuto = Number(partes[1]);
  if (!Number.isInteger(hora) || !Number.isInteger(minuto)) return null;
  if (hora < 0 || hora > 23 || minuto < 0 || minuto > 59) return null;
  return hora * 60 + minuto;
}

// C13: horas entre começo e término; término menor = virou a noite.
// Acima de 16h, ignora (provavelmente erro de digitação).
// LIMPEZA1 (29/12/2026): horasTrabalhadas removida, sem nenhuma chamada.
// TURNOS: um lançamento do dia pode ter vários turnos
// (trabalhou, parou, voltou). O valor continua um só: o
// total do dia. As horas somam só os turnos — a pausa não
// conta — e o ganho por hora é valor total ÷ horas dos
// turnos. Sem turno, nada muda. Lançamento antigo, com um
// começo/fim só (horaInicioDia/horaTerminoDia), vira um
// turno único automaticamente.

// TURNOS: intervalos de uma lista de turnos em minutos.
// Término menor que o começo = virou a meia-noite.
function intervalosTurnosTURNOS(turnos) {
  const intervalos = [];
  for (const turno of turnos || []) {
    const comeco = minutosDoHorario(turno && turno.inicio);
    const fimBruto = minutosDoHorario(turno && turno.termino);
    if (comeco === null || fimBruto === null) return null;
    let fim = fimBruto;
    if (fim < comeco) fim += 24 * 60;
    if (fim <= comeco) return null;
    intervalos.push({ inicio: comeco, fim, turno });
  }
  return intervalos.sort((a, b) => a.inicio - b.inicio);
}

// TURNOS: dois turnos se sobrepõem? Compara também com
// deslocamento de um dia, para turno que vira a noite
// (22h às 2h) não aceitar outro de 1h às 3h no mesmo dia.
function turnosSobrepostosTURNOS(intervalos) {
  for (let a = 0; a < intervalos.length; a++) {
    for (let b = a + 1; b < intervalos.length; b++) {
      for (const deslocamento of [-24 * 60, 0, 24 * 60]) {
        const inicioB = intervalos[b].inicio + deslocamento;
        const fimB = intervalos[b].fim + deslocamento;
        if (inicioB < intervalos[a].fim && intervalos[a].inicio < fimB) {
          return true;
        }
      }
    }
  }
  return false;
}

// TURNOS: valida a lista vinda do formulário ou de um
// lançamento salvo. Linha totalmente vazia é ignorada;
// linha pela metade é erro. Devolve turnos ordenados,
// horas totais (só turnos, sem pausa) ou a mensagem.
function validarTurnosTURNOS(lista) {
  const preenchidos = (lista || []).filter(
    turno => turno && (turno.inicio || turno.termino)
  );
  if (!preenchidos.length) {
    return { ok: true, turnos: [], horas: null, erro: "" };
  }
  if (preenchidos.some(turno => !turno.inicio || !turno.termino)) {
    return {
      ok: false, turnos: [], horas: null,
      erro: "Confira os turnos: cada turno precisa de começo e término"
    };
  }
  const intervalos = intervalosTurnosTURNOS(preenchidos);
  if (!intervalos) {
    return {
      ok: false, turnos: [], horas: null,
      erro: "Confira os horários dos turnos"
    };
  }
  const minutos = intervalos.reduce(
    (soma, intervalo) => soma + (intervalo.fim - intervalo.inicio), 0
  );
  if (minutos <= 0 || minutos > 16 * 60) {
    return {
      ok: false, turnos: [], horas: null,
      erro: "Confira os turnos: o total trabalhado precisa ser de até 16 horas"
    };
  }
  if (turnosSobrepostosTURNOS(intervalos)) {
    return {
      ok: false, turnos: [], horas: null,
      erro: "Confira os turnos: dois turnos estão no mesmo horário"
    };
  }
  return {
    ok: true,
    turnos: intervalos.map(intervalo => ({
      inicio: intervalo.turno.inicio,
      termino: intervalo.turno.termino
    })),
    horas: minutos / 60,
    erro: ""
  };
}

// TURNOS: turnos de um lançamento salvo. Novo usa
// turnosDia; antigo, com começo/fim únicos, vira um turno.
function turnosDoLancamentoTURNOS(item) {
  if (!item) return [];
  if (Array.isArray(item.turnosDia) && item.turnosDia.length) {
    const validacao = validarTurnosTURNOS(item.turnosDia);
    return validacao.ok ? validacao.turnos : [];
  }
  if (item.horaInicioDia && item.horaTerminoDia) {
    const validacao = validarTurnosTURNOS([{
      inicio: item.horaInicioDia,
      termino: item.horaTerminoDia
    }]);
    return validacao.ok ? validacao.turnos : [];
  }
  return [];
}

// TURNOS: horas trabalhadas de um lançamento (só turnos).
function horasTurnosTURNOS(item) {
  const turnos = turnosDoLancamentoTURNOS(item);
  if (!turnos.length) return null;
  const validacao = validarTurnosTURNOS(turnos);
  return validacao.ok ? validacao.horas : null;
}

// TURNOS: começo do primeiro turno, em minutos, para a
// inteligência de faixa de horário.
function primeiroInicioTurnosTURNOS(item) {
  const turnos = turnosDoLancamentoTURNOS(item);
  if (!turnos.length) return null;
  return minutosDoHorario(turnos[0].inicio);
}

// TURNOS: horas de um dia com vários lançamentos (Uber e
// 99 separados). Junta os intervalos e conta a união uma
// vez só: turno repetido nos dois não dobra, turnos em
// horários diferentes somam.
function horasDoDiaTURNOS(itens) {
  const todos = [];
  for (const item of itens || []) {
    todos.push(...turnosDoLancamentoTURNOS(item));
  }
  if (!todos.length) return null;
  const intervalos = intervalosTurnosTURNOS(todos);
  if (!intervalos) return null;
  // União dos intervalos, também olhando a virada da noite.
  const expandidos = [];
  for (const intervalo of intervalos) {
    expandidos.push(intervalo);
    if (intervalo.fim > 24 * 60) {
      expandidos.push({
        inicio: intervalo.inicio - 24 * 60,
        fim: intervalo.fim - 24 * 60
      });
    }
  }
  expandidos.sort((a, b) => a.inicio - b.inicio);
  let minutos = 0;
  let atual = null;
  for (const intervalo of expandidos) {
    if (!atual) {
      atual = { ...intervalo };
    } else if (intervalo.inicio <= atual.fim) {
      atual.fim = Math.max(atual.fim, intervalo.fim);
    } else {
      minutos += atual.fim - atual.inicio;
      atual = { ...intervalo };
    }
  }
  if (atual) minutos += atual.fim - atual.inicio;
  if (minutos <= 0 || minutos > 24 * 60) return null;
  return minutos / 60;
}

// MAT6 item 3: média de ganho por hora ponderada pelas horas.
// Agrupa por dia e usa as horas dos turnos uma vez só, mas o
// numerador soma SÓ os lançamentos que têm horário lançado.
// Lançamento sem horário no mesmo dia não infla mais o R$/h
// (antes: R$ 300 em 8h + R$ 200 sem horário virava R$ 62,50/h).
function ganhoPorHoraMedio(lancamentos) {
  const porDia = {};
  for (const item of lancamentos || []) {
    if (!item || !item.data) continue;
    if (!porDia[item.data]) porDia[item.data] = [];
    porDia[item.data].push(item);
  }
  let totalGanhos = 0;
  let totalHoras = 0;
  for (const itensDia of Object.values(porDia)) {
    const horas = horasDoDiaTURNOS(itensDia);
    if (horas) {
      totalGanhos += itensDia
        .filter(item => turnosDoLancamentoTURNOS(item).length)
        .reduce((soma, item) => soma + numeroSeguro(item.valor), 0);
      totalHoras += horas;
    }
  }
  if (totalHoras <= 0) return null;
  return totalGanhos / totalHoras;
}

// MAT6 item 2: duração (horas) da união de intervalos em
// minutos, contando a virada da noite uma vez só.
function duracaoUniaoIntervalosMAT6(intervalos) {
  const expandidos = [];
  for (const intervalo of intervalos || []) {
    expandidos.push(intervalo);
    if (intervalo.fim > 24 * 60) {
      expandidos.push({
        inicio: intervalo.inicio - 24 * 60,
        fim: intervalo.fim - 24 * 60
      });
    }
  }
  expandidos.sort((a, b) => a.inicio - b.inicio);
  let minutos = 0;
  let atual = null;
  for (const intervalo of expandidos) {
    if (!atual) atual = { ...intervalo };
    else if (intervalo.inicio <= atual.fim) {
      atual.fim = Math.max(atual.fim, intervalo.fim);
    } else {
      minutos += atual.fim - atual.inicio;
      atual = { ...intervalo };
    }
  }
  if (atual) minutos += atual.fim - atual.inicio;
  return minutos > 0 ? minutos / 60 : null;
}

// MAT6 item 2: dois conjuntos de intervalos se sobrepõem?
// Compara também deslocando um dia, para turno da noite.
function intervalosSobrepoemMAT6(a, b) {
  for (const ia of a || []) {
    for (const ib of b || []) {
      for (const deslocamento of [-24 * 60, 0, 24 * 60]) {
        if (
          ib.inicio + deslocamento < ia.fim &&
          ia.inicio < ib.fim + deslocamento
        ) return true;
      }
    }
  }
  return false;
}

// TURNOS: linha do histórico com os turnos do lançamento.
function linhaGanhoPorHora(item) {
  const turnos = turnosDoLancamentoTURNOS(item);
  const horas = horasTurnosTURNOS(item);
  if (!turnos.length || horas === null) return "";
  const porHora = numeroSeguro(item.valor) / horas;
  const textoTurnos = turnos
    .map(turno => `${turno.inicio} às ${turno.termino}`)
    .join(" • ");
  return `<div>⏰ ${textoTurnos} (${horas.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}h) • ${formatarMoeda(porHora)}/h</div>`;
}

// B12: chave de data no fuso local (Brasil), não em UTC.
function chaveDataLocal(data) {
  const d = new Date(data);
  return d.getFullYear() + "-" +
    String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");
}

// A2/A3: dias que restam na semana (segunda a domingo), contando hoje.
function diasRestantesNaSemana(hoje) {
  const dia = (hoje || new Date()).getDay(); // 0=domingo ... 6=sábado
  return dia === 0 ? 1 : 8 - dia;
}

// A1: projeção do mês realista. Em vez de supor que o motorista roda
// todos os dias do mês, usa a frequência real dele até aqui:
// dias previstos no mês = frequência de dias rodados x dias do mês.
function projecaoMesRealista(totalAtual, diasTrabalhados, diasDecorridos, diasNoMes) {
  if (!diasTrabalhados || diasTrabalhados <= 0) return 0;
  const mediaDiaria = totalAtual / diasTrabalhados;
  // MAT6 item 5: no começo do mês a frequência observada é
  // instável (1 dia trabalhado em 1 dia decorrido = 100% e a
  // projeção explodia: R$ 300 no dia 1 viravam R$ 9.300).
  // Amortecemos com um passado fictício de 14 dias a 5/7 de
  // frequência, que perde peso conforme o mês anda. Com o
  // mês maduro, a conta volta a ser a frequência real.
  const pesoPassado = Math.max(0, 14 - Math.max(0, diasDecorridos));
  const frequencia = Math.min(1,
    (diasTrabalhados + pesoPassado * (5 / 7)) /
    (Math.max(1, diasDecorridos) + pesoPassado)
  );
  const diasPrevistos = Math.min(
    diasNoMes,
    Math.max(diasTrabalhados, Math.round(frequencia * diasNoMes))
  );
  return Math.max(totalAtual, mediaDiaria * diasPrevistos);
}

// A4: maior sequência de dias seguidos (consecutivos) numa lista de datas.
function maiorSequenciaDias(datas) {
  const unicas = [...new Set((datas || []).filter(Boolean))].sort();
  let maior = 0, atual = 0, anterior = null;
  for (const chave of unicas) {
    const dia = new Date(chave + "T00:00:00");
    if (anterior && Math.round((dia - anterior) / 86400000) === 1) {
      atual += 1;
    } else {
      atual = 1;
    }
    maior = Math.max(maior, atual);
    anterior = dia;
  }
  return maior;
}

// A6: selo de lucro pode ficar negativo quando há prejuízo.
function seloLucroPercentual(percentualGastos) {
  return 100 - numeroSeguro(percentualGastos);
}

// TELA: sobrou de verdade na semana = faturamento da semana
// menos gastos da semana (mesma conta do lucro líquido).
// Custos fixos NÃO entram: são lembrança de pagamento em aba
// separada, decisão do Andre. Valor vazio/inválido vira 0,
// nunca NaN; resultado negativo aparece, não é escondido.
function calcularSobrouVerdade(faturamentoSemana, gastosSemana) {
  return numeroSeguro(faturamentoSemana) - numeroSeguro(gastosSemana);
}

// TELA-FIX: resumo da tela inicial calculado num lugar só, a
// partir das listas já filtradas do usuário. HOJE soma só os
// lançamentos com a data de hoje; SEMANA soma a semana toda;
// SOBROU é semana menos gastos da semana. Como é recalculado
// inteiro a cada atualização (corridas ou gastos, na ordem que
// chegarem), o resultado final é sempre o mesmo.
function calcularResumoHomeTela(itensSemana, gastosSemana, chaveHoje) {
  const itens = Array.isArray(itensSemana) ? itensSemana : [];
  const gastos = Array.isArray(gastosSemana) ? gastosSemana : [];
  const semana = itens.reduce(
    (soma, item) => soma + numeroSeguro(item && item.valor),
    0
  );
  const hoje = itens
    .filter(item => item && item.data === chaveHoje)
    .reduce((soma, item) => soma + numeroSeguro(item.valor), 0);
  const totalGastosSemana = gastos.reduce(
    (soma, item) => soma + numeroSeguro(item && item.valor),
    0
  );
  return {
    hoje,
    semana,
    gastosSemana: totalGastosSemana,
    sobrou: calcularSobrouVerdade(semana, totalGastosSemana)
  };
}


// SEG-INICIO: funções puras do ranking público (testáveis).
// O documento público guarda SÓ o que o ranking mostra: nome de
// exibição, grupo, meta semanal e totais por semana (valor e
// número de corridas). Nada de e-mail, origem, horário, gasto
// ou lançamento individual de outro motorista.
// COMPARACAO-FIX3: cada semana guarda também "dias", os totais
// por dia da semana (segunda a domingo, 7 números somados do
// dia, sem lançamento individual). É o mínimo para a linha
// Corrida da Semana desenhar os outros motoristas e comparar,
// sem inventar acumulado estimado. Fica dentro de "semanas",
// então o hasOnly das regras não muda: não precisa colar
// regras de novo.
function indiceDiaSemanaCOMPARACAO(dataTexto) {
  if (!dataTexto) return -1;
  const data = new Date(dataTexto + "T00:00:00");
  if (isNaN(data.getTime())) return -1;
  return (data.getDay() + 6) % 7;
}

// COMPARACAO-FIX3: normaliza os totais por dia vindos do
// documento público. Documento antigo, sem "dias", devolve
// null (sem histórico diário), nunca zeros inventados.
function diasPublicosCOMPARACAO(dias) {
  if (!Array.isArray(dias) || dias.length !== 7) return null;
  const normalizados = dias.map(valor => numeroSeguro(valor));
  return normalizados.some(valor => valor > 0) ? normalizados : null;
}
function chaveSemanaSEG(dataTexto) {
  if (!dataTexto) return "";
  const data = new Date(dataTexto + "T00:00:00");
  if (isNaN(data.getTime())) return "";
  const dia = data.getDay();
  const diferenca = dia === 0 ? -6 : 1 - dia;
  data.setDate(data.getDate() + diferenca);
  return chaveDataLocal(data);
}

function montarDocumentoRankingPublicoSEG(dados) {
  const corridas = Array.isArray(dados && dados.corridas) ? dados.corridas : [];
  const semanas = {};
  for (const item of corridas) {
    if (!item || !item.data) continue;
    const chave = chaveSemanaSEG(item.data);
    if (!chave) continue;
    if (!semanas[chave]) {
      semanas[chave] = { total: 0, corridas: 0, dias: [0, 0, 0, 0, 0, 0, 0] };
    }
    semanas[chave].total += numeroSeguro(item.valor);
    semanas[chave].corridas += Math.max(0, Math.round(numeroSeguro(item.corridas)));
    const indiceDia = indiceDiaSemanaCOMPARACAO(item.data);
    if (indiceDia >= 0) {
      semanas[chave].dias[indiceDia] += numeroSeguro(item.valor);
    }
  }
  const hoje = (dados && dados.hoje) || new Date();
  const semanaAtual = chaveSemanaSEG(chaveDataLocal(hoje));
  const atual = semanas[semanaAtual] ||
    { total: 0, corridas: 0, dias: [0, 0, 0, 0, 0, 0, 0] };
  const meta = Math.max(0, numeroSeguro(dados && dados.metaSemanal));
  return {
    uid: String((dados && dados.uid) || ""),
    nomeExibicao: String((dados && dados.nomeExibicao) || "Motorista"),
    grupoId: String((dados && dados.grupoId) || ""),
    metaSemanal: meta,
    semanaAtual,
    totalSemana: atual.total,
    corridasSemana: atual.corridas,
    percentualMeta: meta > 0 ? Math.round((atual.total / meta) * 100) : 0,
    semanas
  };
}

// SEG: ranking de uma semana a partir dos documentos públicos.
// grupoId vazio = todos; com grupoId, só membros daquele grupo.
function rankingDaSemanaPublicoSEG(docs, chaveSemana, grupoId) {
  const lista = [];
  for (const docPublico of docs || []) {
    if (!docPublico) continue;
    if (grupoId && docPublico.grupoId !== grupoId) continue;
    const semana = (docPublico.semanas || {})[chaveSemana];
    if (!semana || numeroSeguro(semana.total) <= 0) continue;
    const meta = Math.max(0, numeroSeguro(docPublico.metaSemanal));
    lista.push({
      uid: docPublico.uid || docPublico.id || "",
      nome: docPublico.nomeExibicao || "Motorista",
      valor: numeroSeguro(semana.total),
      corridas: Math.max(0, Math.round(numeroSeguro(semana.corridas))),
      meta,
      progresso: meta > 0 ? Math.round((numeroSeguro(semana.total) / meta) * 100) : 0,
      // COMPARACAO-FIX3: totais por dia para a linha de
      // comparação; documento antigo sem dias fica null.
      dias: diasPublicosCOMPARACAO(semana.dias)
    });
  }
  lista.sort((a, b) => b.valor - a.valor);
  return lista;
}
// SEG-FIX: entrada do próprio motorista para os gráficos,
// montada só das próprias corridas da semana selecionada.
// Assim pizza e linha funcionam mesmo sem rankingPublico
// (regras novas ainda não publicadas ou sincronização pendente).
// Sem lançamento na semana, retorna null (estado vazio claro).
function entradaPropriaGraficoSEG(corridasSemana, uid, nome) {
  const lista = Array.isArray(corridasSemana) ? corridasSemana : [];
  let valor = 0;
  let corridas = 0;
  const historico = [];
  for (const item of lista) {
    if (!item || !item.data) continue;
    const valorItem = numeroSeguro(item.valor);
    const corridasItem = Math.max(0, Math.round(numeroSeguro(item.corridas)));
    valor += valorItem;
    corridas += corridasItem;
    historico.push({ data: item.data, valor: valorItem, corridas: corridasItem });
  }
  if (!historico.length || valor <= 0) return null;
  const dias = [0, 0, 0, 0, 0, 0, 0];
  for (const item of historico) {
    const indiceDia = indiceDiaSemanaCOMPARACAO(item.data);
    if (indiceDia >= 0) dias[indiceDia] += numeroSeguro(item.valor);
  }
  return {
    uid: String(uid || ""),
    nome: String(nome || "Motorista"),
    valor,
    corridas,
    historico,
    dias: diasPublicosCOMPARACAO(dias)
  };
}

// SEG-FIX: junta o ranking público (quando existe) com a
// entrada própria. A própria sempre entra com histórico diário
// (só o dono vê o detalhe dia a dia); os demais vêm do público
// só com total semanal, sem histórico. Público vazio + própria
// presente = gráfico só do próprio motorista, nunca em branco.
function mesclarRankingGraficoSEG(rankingPublico, entradaPropria) {
  const lista = (Array.isArray(rankingPublico) ? rankingPublico : [])
    .filter(item => item && numeroSeguro(item.valor) > 0)
    .map(item => ({
      ...item,
      valor: numeroSeguro(item.valor),
      historico: Array.isArray(item.historico) ? item.historico : [],
      dias: diasPublicosCOMPARACAO(item.dias)
    }));
  if (entradaPropria) {
    const indice = lista.findIndex(
      item => entradaPropria.uid && item.uid === entradaPropria.uid
    );
    if (indice >= 0) lista[indice] = entradaPropria;
    else lista.push(entradaPropria);
  }
  lista.sort((a, b) => b.valor - a.valor);
  return lista;
}
// SEG-FIM

// COMPARACAO-FIX: comparação com outros motoristas na tela
// Gráfico e nos Rankings. Causa do problema: sem grupo, o
// código zerava o ranking da semana e a tela Gráfico lia só
// o documento do próprio motorista, então os outros sumiam
// da comparação mesmo tendo rankingPublico. Agora a
// comparação geral mostra todos os motoristas que têm
// documento público com lançamento na semana; o grupo, quando
// existe, aparece como seção separada e rotulada. Nada de
// e-mail ou lançamento alheio: só nome e total semanal que o
// rankingPublico já guarda. Função pura para teste.
// COMPARACAO-FIX3: grupo com exatamente as mesmas pessoas da
// comparação geral não se repete embaixo (foto do Andre:
// França e Andre na geral e de novo em "Seu grupo"). Grupo
// menor que a geral continua aparecendo, rotulado. Função
// pura para teste.
function grupoDuplicadoCOMPARACAO(geral, grupo) {
  const listaGeral = Array.isArray(geral) ? geral : [];
  const listaGrupo = Array.isArray(grupo) ? grupo : [];
  if (!listaGrupo.length) return true;
  if (listaGrupo.length !== listaGeral.length) return false;
  const uidsGeral = new Set(
    listaGeral.map(item => item && item.uid).filter(Boolean).map(String)
  );
  return listaGrupo.every(
    item => item && item.uid && uidsGeral.has(String(item.uid))
  );
}

function comparacaoSemanaCOMPARACAO(docs, chaveSemana, grupoId, uidProprio) {
  const listaDocs = Array.isArray(docs) ? docs : [];
  const geral = rankingDaSemanaPublicoSEG(listaDocs, chaveSemana, "");
  const grupo = grupoId
    ? rankingDaSemanaPublicoSEG(listaDocs, chaveSemana, grupoId)
    : null;
  const outrosComDocumento = listaDocs.filter(
    d => d && (d.uid || d.id) && (d.uid || d.id) !== uidProprio
  ).length;
  const outrosNaSemana = geral.filter(
    item => item.uid && item.uid !== uidProprio
  ).length;
  let estado = "com-outros";
  let aviso = "";
  if (outrosNaSemana === 0 && outrosComDocumento === 0) {
    estado = "sem-outros";
    aviso = "Ainda não há outros motoristas na comparação. " +
      "Quem já lançava antes entra quando abre o MMS atualizado " +
      "ou quando o admin abre o MMS e a migração automática " +
      "cria o documento público dele.";
  } else if (outrosNaSemana === 0) {
    estado = "outros-sem-lancamento";
    aviso = "Outros motoristas já estão no MMS, mas ainda não " +
      "lançaram nada nesta semana. Quando lançarem, entram " +
      "nesta comparação.";
  }
  // COMPARACAO-FIX3: só mostra a seção do grupo quando ela
  // traz gente diferente da lista geral.
  const mostrarGrupo = Boolean(grupo && grupo.length) &&
    !grupoDuplicadoCOMPARACAO(geral, grupo);
  return {
    geral, grupo, mostrarGrupo, estado, aviso,
    outrosComDocumento, outrosNaSemana
  };
}
// COMPARACAO-FIX2: por que os outros motoristas sumiram?
// Antes da segurança de 25/12/2026, o MMS lia as corridas
// de TODO MUNDO (qualquer logado podia ler), então quem tinha
// lançamento na semana aparecia na comparação mesmo de folga
// hoje. Depois da segurança, a comparação lê só a coleção
// rankingPublico, e o documento de cada motorista só nasce
// quando ELE abre o MMS novo (sincronizarRankingPublicoSEG).
// Quem está de folga no Natal e não abriu o app depois da
// segurança ficou sem documento e sumiu da comparação, mesmo
// tendo lançamento na semana. Não foi a inteligência nem o
// visual: foi a troca da fonte de dados sem migração.
//
// Correção: migração segura pelo admin. O admin já pode ler
// usuarios e corridas pelas regras (é assim que o backup
// funciona). Com esses dados ele monta o documento público
// mínimo (só nome, grupo, meta e totais por semana) de quem
// ainda não tem documento, sem expor e-mail nem lançamento
// individual. Documento que já existe nunca é sobrescrito:
// quem já abriu o app novo continua dono do próprio documento.
// Função pura para teste: recebe usuarios, corridas e os
// documentos públicos existentes e devolve só os documentos
// que faltam criar.
function montarDocumentosMigracaoCOMPARACAO(usuarios, corridas, docsExistentes, hoje) {
  const listaUsuarios = Array.isArray(usuarios) ? usuarios : [];
  const listaCorridas = Array.isArray(corridas) ? corridas : [];
  const existentes = new Set(
    (Array.isArray(docsExistentes) ? docsExistentes : [])
      .map(d => d && (d.uid || d.id))
      .filter(Boolean)
      .map(String)
  );
  // COMPARACAO-FIX3: documento criado antes desta correção
  // não tem os totais por dia ("dias") e a linha dele não
  // aparece na Corrida da Semana. O admin remonta só esses
  // documentos a partir das corridas que já pode ler;
  // documento completo continua intocado.
  const semDias = new Set(
    (Array.isArray(docsExistentes) ? docsExistentes : [])
      .filter(d => {
        if (!d || !(d.uid || d.id)) return false;
        const semanasDoc = d.semanas || {};
        const chaves = Object.keys(semanasDoc);
        if (!chaves.length) return true;
        return chaves.some(
          chave => !diasPublicosCOMPARACAO(
            semanasDoc[chave] && semanasDoc[chave].dias
          ) && numeroSeguro(semanasDoc[chave] && semanasDoc[chave].total) > 0
        );
      })
      .map(d => String(d.uid || d.id))
  );
  // Lançamento antigo pode não ter uid, só e-mail/nome (a
  // exclusão de conta do admin procura por e-mail). Casa o
  // lançamento com a ficha pelo uid ou pelo e-mail.
  const porEmail = {};
  for (const usuario of listaUsuarios) {
    if (usuario && usuario.id && usuario.email) {
      porEmail[String(usuario.email).toLowerCase()] = usuario;
    }
  }
  const corridasPorUsuario = {};
  const nomePorUsuario = {};
  for (const item of listaCorridas) {
    if (!item || !item.data || !item.valor) continue;
    let uid = item.uid ? String(item.uid) : "";
    if (!uid && item.email) {
      const dono = porEmail[String(item.email).toLowerCase()];
      if (dono) uid = String(dono.id);
    }
    if (!uid) continue;
    if (!corridasPorUsuario[uid]) corridasPorUsuario[uid] = [];
    corridasPorUsuario[uid].push(item);
    if (!nomePorUsuario[uid] && item.nome) {
      nomePorUsuario[uid] = String(item.nome);
    }
  }
  const documentos = [];
  for (const usuario of listaUsuarios) {
    if (!usuario || !usuario.id) continue;
    const uid = String(usuario.id);
    // CADASTRO-DIRETO (02/01/2027): sem aprovação manual,
    // pendente antigo também é motorista de verdade e entra
    // na comparação; só bloqueado fica fora.
    if (usuario.status === "bloqueado") continue;
    // COMPARACAO-FIX3: existente completo não sobrescreve;
    // existente sem os totais por dia é remontado uma vez.
    if (existentes.has(uid) && !semDias.has(uid)) continue;
    const corridasDele = corridasPorUsuario[uid] || [];
    // Sem nenhum lançamento, não há o que comparar: não cria
    // documento vazio nem inventa motorista.
    if (!corridasDele.length) continue;
    const nome = usuario.nomeExibicao || nomePorUsuario[uid] ||
      (usuario.email ? String(usuario.email).split("@")[0] : "Motorista");
    documentos.push(montarDocumentoRankingPublicoSEG({
      uid,
      nomeExibicao: nome,
      grupoId: usuario.grupoId || "",
      metaSemanal: usuario.metaSemanal || 0,
      corridas: corridasDele,
      hoje
    }));
  }
  return documentos;
}

// COMPARACAO-FIX: estado da comparação da semana selecionada
// na tela Gráfico (geral, grupo e aviso), preenchido ao
// carregar a semana para o cartão do resultado usar.
let comparacaoGraficoCOMPARACAO = null;


// INTEL-INICIO: inteligência do MMS (top 5 aprovado pelo Andre
// em 25/12/2026). Funções puras, calculadas no aparelho com os
// dados que o MMS já coleta. Sem cronômetro, sem repetir valor
// de ontem, custos fixos fora do lucro e nenhuma promessa de
// ganho: previsão é estimativa pelo histórico. Com poucos
// dados, as funções dizem que ainda estão aprendendo em vez de
// afirmar conclusão falsa. Nunca retornam NaN.

// INTEL: data "AAAA-MM-DD" válida vira Date local; resto, null.
function dataLocalINTEL(texto) {
  if (typeof texto !== "string") return null;
  const partes = texto.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!partes) return null;
  const data = new Date(
    Number(partes[1]),
    Number(partes[2]) - 1,
    Number(partes[3])
  );
  if (
    data.getFullYear() !== Number(partes[1]) ||
    data.getMonth() !== Number(partes[2]) - 1 ||
    data.getDate() !== Number(partes[3])
  ) {
    return null;
  }
  return data;
}

// INTEL: segunda-feira da semana de uma data (semana seg-dom).
function inicioSemanaINTEL(data) {
  const d = new Date(data);
  d.setHours(0, 0, 0, 0);
  const dia = d.getDay(); // 0=domingo ... 6=sábado
  d.setDate(d.getDate() + (dia === 0 ? -6 : 1 - dia));
  return d;
}

// INTEL: dia da semana no padrão seg=1 ... dom=7.
function diaSemanaINTEL(data) {
  const dia = data.getDay();
  return dia === 0 ? 7 : dia;
}

const NOMES_DIAS_INTEL = {
  1: "segunda",
  2: "terça",
  3: "quarta",
  4: "quinta",
  5: "sexta",
  6: "sábado",
  7: "domingo"
};

// INTEL: agrupa lançamentos por dia. TURNOS: horas do dia
// são a união dos turnos lançados (Uber e 99 no mesmo dia
// com o mesmo turno não contam duas vezes; turnos em
// horários diferentes somam, pausa fora).
function agruparDiasINTEL(lancamentos) {
  const porDia = {};
  for (const item of lancamentos || []) {
    if (!item || !dataLocalINTEL(item.data)) continue;
    if (!porDia[item.data]) {
      porDia[item.data] = {
        data: item.data,
        total: 0,
        // MAT6 item 3: só o valor dos lançamentos com horário,
        // para o R$/h não misturar valor sem horário.
        totalComHorario: 0,
        corridas: 0,
        horas: null,
        inicioMinutos: null
      };
    }
    const dia = porDia[item.data];
    dia.total += numeroSeguro(item.valor);
    if (turnosDoLancamentoTURNOS(item).length) {
      dia.totalComHorario += numeroSeguro(item.valor);
    }
    dia.corridas += Math.max(0, Math.round(numeroSeguro(item.corridas)));
    if (!dia.itens) dia.itens = [];
    dia.itens.push(item);
    // TURNOS: faixa de horário pelo começo do primeiro turno.
    const inicio = primeiroInicioTurnosTURNOS(item);
    if (inicio !== null) {
      dia.inicioMinutos =
        dia.inicioMinutos === null
          ? inicio
          : Math.min(dia.inicioMinutos, inicio);
    }
  }
  for (const dia of Object.values(porDia)) {
    dia.horas = horasDoDiaTURNOS(dia.itens);
    delete dia.itens;
  }
  return Object.values(porDia).sort((a, b) => a.data.localeCompare(b.data));
}

// INTEL item 1 (base): padrão de trabalho do motorista nas
// últimas 8 semanas completas — em quais dias da semana ele
// costuma trabalhar. Semanas antes do primeiro lançamento não
// contam como folga. "suficiente" exige 3+ semanas observadas.
function padraoTrabalhoINTEL(lancamentos, hoje) {
  const referencia = hoje ? new Date(hoje) : new Date();
  referencia.setHours(0, 0, 0, 0);
  const inicioAtual = inicioSemanaINTEL(referencia);
  const dias = agruparDiasINTEL(lancamentos).filter(
    dia => dataLocalINTEL(dia.data) < inicioAtual
  );
  const probabilidadePorDia = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  if (!dias.length) {
    return {
      semanasObservadas: 0,
      probabilidadePorDia,
      diasTipicosSemana: 0,
      suficiente: false
    };
  }
  const primeiraSemana = inicioSemanaINTEL(dataLocalINTEL(dias[0].data));
  const semanasDesdeInicio =
    Math.round((inicioAtual - primeiraSemana) / (7 * 86400000));
  const semanasObservadas = Math.max(0, Math.min(8, semanasDesdeInicio));
  if (semanasObservadas <= 0) {
    return {
      semanasObservadas: 0,
      probabilidadePorDia,
      diasTipicosSemana: 0,
      suficiente: false
    };
  }
  const janelaInicio = new Date(inicioAtual);
  janelaInicio.setDate(janelaInicio.getDate() - semanasObservadas * 7);
  const contagem = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  for (const dia of dias) {
    const data = dataLocalINTEL(dia.data);
    if (data < janelaInicio) continue;
    contagem[diaSemanaINTEL(data)] += 1;
  }
  let diasTipicosSemana = 0;
  for (let d = 1; d <= 7; d++) {
    probabilidadePorDia[d] = Math.min(1, contagem[d] / semanasObservadas);
    diasTipicosSemana += probabilidadePorDia[d];
  }
  return {
    semanasObservadas,
    probabilidadePorDia,
    diasTipicosSemana,
    suficiente: semanasObservadas >= 3
  };
}

// INTEL item 1: quantos dias de trabalho ainda são esperados
// até domingo, pelo padrão do motorista. Hoje só conta se ele
// ainda não lançou hoje. Sem padrão suficiente, cai para os
// dias de calendário e marca que é estimativa simples.
function diasEsperadosRestantesINTEL(padrao, hoje, jaTrabalhouHoje) {
  const referencia = hoje ? new Date(hoje) : new Date();
  const hojeSemana = diaSemanaINTEL(referencia);
  const calendario = Math.max(
    0,
    8 - hojeSemana - (jaTrabalhouHoje ? 1 : 0)
  );
  if (!padrao || !padrao.suficiente) {
    return { dias: calendario, calendario, peloPadrao: false };
  }
  let esperado = 0;
  for (let d = hojeSemana; d <= 7; d++) {
    if (d === hojeSemana && jaTrabalhouHoje) continue;
    esperado += numeroSeguro(padrao.probabilidadePorDia[d]);
  }
  return { dias: esperado, calendario, peloPadrao: true };
}

// INTEL item 1: quanto falta por dia trabalhado e por hora.
// Por hora usa o ganho/hora médio do próprio motorista (só
// dias com horário lançado); sem horário, horas ficam null e
// a tela convida a informar, sem inventar número.
function faltaPorDiaHoraINTEL(dados) {
  const falta = Math.max(0, numeroSeguro(dados && dados.falta));
  const hoje = (dados && dados.hoje) || new Date();
  const lancamentos = (dados && dados.lancamentos) || [];
  const padrao = padraoTrabalhoINTEL(lancamentos, hoje);
  const restantes = diasEsperadosRestantesINTEL(
    padrao,
    hoje,
    Boolean(dados && dados.jaTrabalhouHoje)
  );
  const dias = restantes.dias;
  const ganhoHora = ganhoPorHoraMedio(lancamentos);
  // MAT6 item 4: piso de 1 dia no divisor enquanto resta dia
  // de calendário. Sem isso, domingo com probabilidade 0,25
  // e falta de R$ 300 pedia "R$ 1.200 por dia trabalhado" —
  // mais que a falta inteira. porDia nunca passa da falta.
  const divisor = restantes.calendario > 0
    ? Math.max(1, dias)
    : dias;
  const porDia = falta > 0 && divisor > 0
    ? Math.min(falta, falta / divisor)
    : 0;
  return {
    falta,
    diasEsperados: dias,
    diasDivisor: divisor,
    diasCalendario: restantes.calendario,
    peloPadrao: restantes.peloPadrao,
    semanasObservadas: padrao.semanasObservadas,
    porDia,
    ganhoHora: ganhoHora !== null && ganhoHora > 0 ? ganhoHora : null,
    horasPorDia:
      porDia > 0 && ganhoHora !== null && ganhoHora > 0
        ? porDia / ganhoHora
        : null,
    horasTotais:
      falta > 0 && ganhoHora !== null && ganhoHora > 0
        ? falta / ganhoHora
        : null
  };
}

// INTEL item 2: projeção da semana em 3 cenários com confiança.
// Com histórico de semanas parecidas (cálculo que já existia),
// usa os cenários dele. Sem histórico, o reserva NÃO é mais
// média × 7: é média × dias que o motorista costuma trabalhar
// (ou calendário, com confiança baixa, enquanto aprende).
function projecaoSemanaINTEL(dados) {
  const total = Math.max(0, numeroSeguro(dados && dados.totalSemana));
  const media = Math.max(0, numeroSeguro(dados && dados.mediaDiaria));
  const historica = dados && dados.projecaoHistorica;
  if (
    historica &&
    numeroSeguro(historica.semanasUsadas) >= 2 &&
    numeroSeguro(historica.projecaoProvavel) > 0
  ) {
    const provavel = Math.max(total, numeroSeguro(historica.projecaoProvavel));
    return {
      conservadora: Math.max(
        total,
        Math.min(provavel, numeroSeguro(historica.projecaoConservadora) || provavel)
      ),
      provavel,
      otimista: Math.max(provavel, numeroSeguro(historica.projecaoOtimista) || provavel),
      confianca: historica.confianca || "baixa",
      semanasUsadas: numeroSeguro(historica.semanasUsadas),
      peloHistorico: true,
      semDados: false
    };
  }
  const restantes = diasEsperadosRestantesINTEL(
    dados && dados.padrao,
    (dados && dados.hoje) || new Date(),
    Boolean(dados && dados.jaTrabalhouHoje)
  );
  if (media <= 0) {
    return {
      conservadora: total,
      provavel: total,
      otimista: total,
      confianca: "baixa",
      semanasUsadas: 0,
      peloHistorico: false,
      semDados: total <= 0
    };
  }
  const provavel = total + media * restantes.dias;
  return {
    conservadora: total + media * Math.max(0, restantes.dias - 1),
    provavel,
    otimista:
      total +
      media * Math.min(restantes.calendario, restantes.dias + 1),
    confianca: "baixa",
    semanasUsadas: 0,
    peloHistorico: false,
    semDados: false
  };
}

// INTEL item 6: melhores dias da semana e faixas de horário
// pelos dados do próprio motorista. Dia/faixa só vira
// "conclusão" com 3+ dias registrados; abaixo disso aparece
// como aprendizado, sem afirmar que é o melhor.
function melhoresDiasHorariosINTEL(lancamentos) {
  const dias = agruparDiasINTEL(lancamentos);
  const porDiaSemana = {};
  const faixas = {
    madrugada: { nome: "madrugada", dias: 0, total: 0, horas: 0 },
    manha: { nome: "manhã", dias: 0, total: 0, horas: 0 },
    tarde: { nome: "tarde", dias: 0, total: 0, horas: 0 },
    noite: { nome: "noite", dias: 0, total: 0, horas: 0 }
  };
  let diasComHorario = 0;
  for (const dia of dias) {
    const data = dataLocalINTEL(dia.data);
    const chave = diaSemanaINTEL(data);
    if (!porDiaSemana[chave]) {
      porDiaSemana[chave] = {
        diaSemana: chave,
        nome: NOMES_DIAS_INTEL[chave],
        dias: 0,
        total: 0,
        diasComHorario: 0,
        totalComHorario: 0,
        horas: 0
      };
    }
    const grupo = porDiaSemana[chave];
    grupo.dias += 1;
    grupo.total += dia.total;
    if (dia.horas) {
      diasComHorario += 1;
      grupo.diasComHorario += 1;
      // MAT6 item 3: numerador só do valor com horário.
      grupo.totalComHorario += numeroSeguro(dia.totalComHorario);
      grupo.horas += dia.horas;
      const horaInicio = Math.floor((dia.inicioMinutos || 0) / 60);
      const faixa =
        horaInicio < 6
          ? faixas.madrugada
          : horaInicio < 12
            ? faixas.manha
            : horaInicio < 18
              ? faixas.tarde
              : faixas.noite;
      faixa.dias += 1;
      // MAT6 item 3: idem na faixa de horário.
      faixa.total += numeroSeguro(dia.totalComHorario);
      faixa.horas += dia.horas;
    }
  }
  const listaDias = Object.values(porDiaSemana)
    .map(grupo => ({
      ...grupo,
      mediaDia: grupo.dias > 0 ? grupo.total / grupo.dias : 0,
      ganhoHora: grupo.horas > 0 ? grupo.totalComHorario / grupo.horas : null,
      conclusivo: grupo.dias >= 3
    }))
    .sort((a, b) => b.mediaDia - a.mediaDia);
  const listaFaixas = Object.values(faixas)
    .filter(faixa => faixa.dias > 0)
    .map(faixa => ({
      ...faixa,
      mediaDia: faixa.dias > 0 ? faixa.total / faixa.dias : 0,
      ganhoHora: faixa.horas > 0 ? faixa.total / faixa.horas : null,
      conclusivo: faixa.dias >= 3
    }))
    .sort((a, b) => (b.ganhoHora || 0) - (a.ganhoHora || 0));
  const diasConclusivos = listaDias.filter(dia => dia.conclusivo);
  const faixasConclusivas = listaFaixas.filter(faixa => faixa.conclusivo);
  return {
    totalDias: dias.length,
    diasComHorario,
    diasSemana: listaDias,
    faixas: listaFaixas,
    melhorDia: diasConclusivos.length ? diasConclusivos[0] : null,
    piorDia:
      diasConclusivos.length > 1
        ? diasConclusivos[diasConclusivos.length - 1]
        : null,
    melhorFaixa: faixasConclusivas.length ? faixasConclusivas[0] : null,
    suficiente: diasConclusivos.length >= 2
  };
}

// INTEL item 7: qual origem rende mais (Uber x 99 x Particular)
// nas últimas 4 semanas: total, por corrida e por hora.
// MAT6 item 2: quando cada origem tem os próprios turnos sem
// sobreposição, o R$/h usa as horas REAIS de cada origem
// (antes as horas eram repartidas na proporção do valor, o
// que forçava o mesmo R$/h para Uber e 99 no mesmo dia).
// Turno realmente compartilhado/sobreposto vira estimativa
// marcada, e estimativa NÃO declara origem vencedora.
// Lançamento sem horário não entra no R$/h (item 3).
function rendimentoOrigensINTEL(lancamentos, hoje) {
  const referencia = hoje ? new Date(hoje) : new Date();
  referencia.setHours(0, 0, 0, 0);
  const inicioJanela = new Date(referencia);
  inicioJanela.setDate(inicioJanela.getDate() - 27);
  const origens = ["Uber", "99", "Particular"];
  const resumo = {};
  for (const origem of origens) {
    resumo[origem] = {
      origem,
      total: 0,
      corridas: 0,
      lancamentos: 0,
      dias: new Set(),
      diasComHorario: new Set(),
      diasComHorarioReal: new Set(),
      totalComHorario: 0,
      totalComHorarioReal: 0,
      horas: 0,
      horasReais: 0,
      aproximado: false
    };
  }
  const porDia = {};
  for (const item of lancamentos || []) {
    if (!item || !origens.includes(item.origem)) continue;
    const data = dataLocalINTEL(item.data);
    if (!data || data < inicioJanela || data > referencia) continue;
    if (!porDia[item.data]) porDia[item.data] = [];
    porDia[item.data].push(item);
    const grupo = resumo[item.origem];
    grupo.total += numeroSeguro(item.valor);
    grupo.corridas += Math.max(0, Math.round(numeroSeguro(item.corridas)));
    grupo.lancamentos += 1;
    grupo.dias.add(item.data);
  }
  for (const [dataTexto, itensDia] of Object.entries(porDia)) {
    // Intervalos e valor com horário, por origem, neste dia.
    const porOrigemDia = {};
    for (const item of itensDia) {
      const turnos = turnosDoLancamentoTURNOS(item);
      if (!turnos.length) continue;
      if (!porOrigemDia[item.origem]) {
        porOrigemDia[item.origem] = { intervalos: [], valor: 0 };
      }
      porOrigemDia[item.origem].intervalos.push(
        ...(intervalosTurnosTURNOS(turnos) || [])
      );
      porOrigemDia[item.origem].valor += numeroSeguro(item.valor);
    }
    const origensComHorario = Object.keys(porOrigemDia);
    if (!origensComHorario.length) continue;
    const horasDia = horasDoDiaTURNOS(itensDia);
    const totalComHorarioDia = origensComHorario.reduce(
      (soma, origem) => soma + porOrigemDia[origem].valor, 0
    );
    for (const origem of origensComHorario) {
      const grupo = resumo[origem];
      const dadosOrigem = porOrigemDia[origem];
      const sobrepoeOutra = origensComHorario.some(outra =>
        outra !== origem &&
        intervalosSobrepoemMAT6(
          dadosOrigem.intervalos, porOrigemDia[outra].intervalos
        )
      );
      grupo.diasComHorario.add(dataTexto);
      grupo.totalComHorario += dadosOrigem.valor;
      if (!sobrepoeOutra) {
        // Horas reais desta origem, sem dividir com ninguém.
        const horasReais = duracaoUniaoIntervalosMAT6(dadosOrigem.intervalos);
        if (horasReais) {
          grupo.horasReais += horasReais;
          grupo.horas += horasReais;
          grupo.totalComHorarioReal += dadosOrigem.valor;
          grupo.diasComHorarioReal.add(dataTexto);
        }
      } else {
        // Turno compartilhado: estimativa proporcional, só
        // para mostrar um número marcado — sem conclusão.
        grupo.aproximado = true;
        if (horasDia && totalComHorarioDia > 0) {
          grupo.horas += horasDia * (dadosOrigem.valor / totalComHorarioDia);
        }
      }
    }
  }
  const lista = origens
    .map(origem => {
      const grupo = resumo[origem];
      const temReal = grupo.horasReais > 0;
      return {
        origem,
        total: grupo.total,
        corridas: grupo.corridas,
        lancamentos: grupo.lancamentos,
        dias: grupo.dias.size,
        diasComHorario: grupo.diasComHorario.size,
        diasComHorarioReal: grupo.diasComHorarioReal.size,
        horas: grupo.horas,
        horasReais: grupo.horasReais,
        porCorrida:
          grupo.corridas > 0 ? grupo.total / grupo.corridas : null,
        // Com horas reais, o R$/h é só da base real. Sem
        // nenhuma, cai para a estimativa marcada.
        ganhoHora: temReal
          ? grupo.totalComHorarioReal / grupo.horasReais
          : grupo.horas > 0
            ? grupo.totalComHorario / grupo.horas
            : null,
        ganhoHoraEstimado: !temReal && grupo.horas > 0,
        aproximado: grupo.aproximado,
        // MAT6 item 2: conclusão só com base real suficiente.
        conclusivo:
          grupo.diasComHorarioReal.size >= 2 && grupo.horasReais >= 4
      };
    })
    .filter(grupo => grupo.lancamentos > 0)
    .sort((a, b) => b.total - a.total);
  const conclusivas = lista
    .filter(grupo => grupo.conclusivo && grupo.ganhoHora !== null)
    .sort((a, b) => b.ganhoHora - a.ganhoHora);
  return {
    origens: lista,
    melhorPorHora: conclusivas.length >= 2 ? conclusivas[0] : null,
    algumAproximado: lista.some(grupo => grupo.aproximado)
  };
}

// INTEL item 11: gasto fora do padrão por categoria. Compara a
// semana atual com a média semanal das 4 semanas completas
// anteriores (só semanas depois do primeiro gasto contam).
// Avisa só quando passa de 40% acima E pelo menos R$ 50 acima,
// para não apitar por trocado. Nunca bloqueia lançamento.
function gastoForaPadraoINTEL(gastos, hoje) {
  const referencia = hoje ? new Date(hoje) : new Date();
  referencia.setHours(0, 0, 0, 0);
  const inicioAtual = inicioSemanaINTEL(referencia);
  const validos = (gastos || []).filter(
    gasto => gasto && dataLocalINTEL(gasto.data) && numeroSeguro(gasto.valor) > 0
  );
  if (!validos.length) {
    return { alertas: [], semanasBase: 0, suficiente: false };
  }
  const primeiro = validos
    .map(gasto => dataLocalINTEL(gasto.data))
    .sort((a, b) => a - b)[0];
  const primeiraSemana = inicioSemanaINTEL(primeiro);
  const semanasCompletas = Math.round(
    (inicioAtual - primeiraSemana) / (7 * 86400000)
  );
  const semanasBase = Math.max(0, Math.min(4, semanasCompletas));
  if (semanasBase < 3) {
    return { alertas: [], semanasBase, suficiente: false };
  }
  const inicioBase = new Date(inicioAtual);
  inicioBase.setDate(inicioBase.getDate() - semanasBase * 7);
  const atualPorCategoria = {};
  const basePorCategoria = {};
  for (const gasto of validos) {
    const data = dataLocalINTEL(gasto.data);
    const categoria = String(gasto.categoria || "outros");
    if (data >= inicioAtual && data <= referencia) {
      atualPorCategoria[categoria] =
        (atualPorCategoria[categoria] || 0) + numeroSeguro(gasto.valor);
    } else if (data >= inicioBase && data < inicioAtual) {
      basePorCategoria[categoria] =
        (basePorCategoria[categoria] || 0) + numeroSeguro(gasto.valor);
    }
  }
  const alertas = [];
  for (const [categoria, atual] of Object.entries(atualPorCategoria)) {
    const media = (basePorCategoria[categoria] || 0) / semanasBase;
    if (media <= 0) continue;
    const diferenca = atual - media;
    if (atual >= media * 1.4 && diferenca >= 50) {
      alertas.push({
        categoria,
        atual,
        mediaSemanal: media,
        diferenca,
        percentualAcima: Math.round((diferenca / media) * 100)
      });
    }
  }
  alertas.sort((a, b) => b.diferenca - a.diferenca);
  return { alertas, semanasBase, suficiente: true };
}

// INTEL item 19: perfil automático de trabalho. Junta o
// padrão de dias (item 1) com horas por dia, média por dia
// da semana e origem principal, só com dados do próprio
// motorista. Com poucas semanas, marca que ainda está
// aprendendo em vez de afirmar um perfil fechado.
function perfilTrabalhoINTEL(lancamentos, hoje) {
  const referencia = hoje ? new Date(hoje) : new Date();
  referencia.setHours(0, 0, 0, 0);
  const padrao = padraoTrabalhoINTEL(lancamentos, referencia);
  const dias = agruparDiasINTEL(lancamentos);
  const diasTipicos = [];
  const diasFolgaTipicos = [];
  for (let d = 1; d <= 7; d++) {
    const prob = numeroSeguro(padrao.probabilidadePorDia[d]);
    if (padrao.suficiente && prob >= 0.5) diasTipicos.push(d);
    if (padrao.suficiente && prob <= 0.25) diasFolgaTipicos.push(d);
  }
  const diasComHorario = dias.filter(dia => dia.horas);
  const horasPorDia = diasComHorario.length
    ? diasComHorario.reduce((soma, dia) => soma + dia.horas, 0) /
      diasComHorario.length
    : null;
  const melhores = melhoresDiasHorariosINTEL(lancamentos);
  const rendimento = rendimentoOrigensINTEL(lancamentos, referencia);
  const totalOrigens = rendimento.origens.reduce(
    (soma, grupo) => soma + grupo.total, 0
  );
  const origemPrincipal = rendimento.origens.length
    ? {
        origem: rendimento.origens[0].origem,
        total: rendimento.origens[0].total,
        percentual:
          totalOrigens > 0
            ? Math.round((rendimento.origens[0].total / totalOrigens) * 100)
            : 0
      }
    : null;
  return {
    semanasObservadas: padrao.semanasObservadas,
    suficiente: padrao.suficiente,
    diasTipicos,
    diasFolgaTipicos,
    diasTipicosSemana: padrao.diasTipicosSemana,
    totalDias: dias.length,
    diasComHorario: diasComHorario.length,
    horasPorDia,
    mediaPorDiaSemana: melhores.diasSemana,
    origemPrincipal
  };
}

// INTEL item 17: recorde perto de bater. Compara o período
// atual (hoje, semana, mês, sequência) com o melhor período
// anterior do mesmo tipo. Só avisa quando falta pouco de
// verdade: até 15% do recorde (ou 1 dia, na sequência).
// Recorde já batido não entra aqui: isso é comemoração de
// outro cartão, não "perto".
function recordePertoINTEL(lancamentos, hoje) {
  const referencia = hoje ? new Date(hoje) : new Date();
  referencia.setHours(0, 0, 0, 0);
  const dias = agruparDiasINTEL(lancamentos).filter(
    dia => dataLocalINTEL(dia.data) <= referencia
  );
  if (dias.length < 3) return null;
  const chaveHoje =
    referencia.getFullYear() + "-" +
    String(referencia.getMonth() + 1).padStart(2, "0") + "-" +
    String(referencia.getDate()).padStart(2, "0");
  const inicioSemana = inicioSemanaINTEL(referencia);
  const candidatos = [];
  const avaliar = (tipo, rotulo, atual, recorde) => {
    if (!(recorde > 0) || !(atual > 0)) return;
    const falta = recorde - atual;
    if (falta <= 0 || falta > recorde * 0.15) return;
    candidatos.push({
      tipo, rotulo, atual, recorde, falta,
      percentual: Math.round((atual / recorde) * 100)
    });
  };
  // Melhor dia anterior x hoje.
  const hojeDia = dias.find(dia => dia.data === chaveHoje);
  const melhorDiaAnterior = dias
    .filter(dia => dia.data !== chaveHoje)
    .reduce((maior, dia) => Math.max(maior, dia.total), 0);
  avaliar("dia", "seu melhor dia", hojeDia ? hojeDia.total : 0, melhorDiaAnterior);
  // Melhor semana anterior x semana atual.
  const porSemana = {};
  const porMes = {};
  for (const dia of dias) {
    const data = dataLocalINTEL(dia.data);
    const chaveSemana = inicioSemanaINTEL(data).getTime();
    porSemana[chaveSemana] = (porSemana[chaveSemana] || 0) + dia.total;
    const chaveMes = data.getFullYear() + "-" + data.getMonth();
    porMes[chaveMes] = (porMes[chaveMes] || 0) + dia.total;
  }
  const semanaAtual = porSemana[inicioSemana.getTime()] || 0;
  const melhorSemanaAnterior = Object.entries(porSemana)
    .filter(([chave]) => Number(chave) !== inicioSemana.getTime())
    .reduce((maior, [, total]) => Math.max(maior, total), 0);
  avaliar("semana", "sua melhor semana", semanaAtual, melhorSemanaAnterior);
  // Melhor mês anterior x mês atual.
  const chaveMesAtual = referencia.getFullYear() + "-" + referencia.getMonth();
  const melhorMesAnterior = Object.entries(porMes)
    .filter(([chave]) => chave !== chaveMesAtual)
    .reduce((maior, [, total]) => Math.max(maior, total), 0);
  avaliar("mes", "seu melhor mês", porMes[chaveMesAtual] || 0, melhorMesAnterior);
  // Sequência atual (terminando hoje ou ontem) x melhor
  // sequência anterior a ela.
  const datas = new Set(dias.map(dia => dia.data));
  const chaveDe = data =>
    data.getFullYear() + "-" +
    String(data.getMonth() + 1).padStart(2, "0") + "-" +
    String(data.getDate()).padStart(2, "0");
  let cursor = new Date(referencia);
  if (!datas.has(chaveDe(cursor))) cursor.setDate(cursor.getDate() - 1);
  let sequenciaAtual = 0;
  while (datas.has(chaveDe(cursor))) {
    sequenciaAtual += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  if (sequenciaAtual > 0) {
    const fimAnterior = new Date(cursor);
    const datasAnteriores = dias
      .map(dia => dia.data)
      .filter(dataTexto => dataLocalINTEL(dataTexto) <= fimAnterior);
    const melhorSequencia = maiorSequenciaDias(datasAnteriores);
    if (melhorSequencia > sequenciaAtual &&
        melhorSequencia - sequenciaAtual === 1) {
      candidatos.push({
        tipo: "sequencia",
        rotulo: "sua maior sequência",
        atual: sequenciaAtual,
        recorde: melhorSequencia,
        falta: 1,
        percentual: Math.round((sequenciaAtual / melhorSequencia) * 100)
      });
    }
  }
  if (!candidatos.length) return null;
  candidatos.sort((a, b) => b.percentual - a.percentual);
  return candidatos[0];
}

// INTEL item 16: resumo de fim de dia e de semana. Quanto
// fez, quanto gastou, quanto sobrou e um destaque verdadeiro
// do próprio histórico. Sem repetir valor de ontem como
// sugestão: dia não se repete, decisão do Andre.
function resumoDiaSemanaINTEL(lancamentos, gastos, hoje) {
  const referencia = hoje ? new Date(hoje) : new Date();
  referencia.setHours(0, 0, 0, 0);
  const chaveHoje =
    referencia.getFullYear() + "-" +
    String(referencia.getMonth() + 1).padStart(2, "0") + "-" +
    String(referencia.getDate()).padStart(2, "0");
  const inicioSemana = inicioSemanaINTEL(referencia);
  const dias = agruparDiasINTEL(lancamentos);
  const hojeDia = dias.find(dia => dia.data === chaveHoje) || null;
  const diasSemana = dias.filter(dia => {
    const data = dataLocalINTEL(dia.data);
    return data >= inicioSemana && data <= referencia;
  });
  const gastosValidos = (gastos || []).filter(
    gasto => gasto && dataLocalINTEL(gasto.data)
  );
  const gastosHoje = gastosValidos
    .filter(gasto => gasto.data === chaveHoje)
    .reduce((soma, gasto) => soma + numeroSeguro(gasto.valor), 0);
  const gastosSemana = gastosValidos
    .filter(gasto => {
      const data = dataLocalINTEL(gasto.data);
      return data >= inicioSemana && data <= referencia;
    })
    .reduce((soma, gasto) => soma + numeroSeguro(gasto.valor), 0);
  const totalSemana = diasSemana.reduce((soma, dia) => soma + dia.total, 0);
  // Destaque verdadeiro: hoje é o melhor mesmo-dia-da-semana
  // do mês (com pelo menos outro igual para comparar), ou o
  // melhor dia da semana atual.
  let destaque = null;
  if (hojeDia && hojeDia.total > 0) {
    const mesmoDiaMes = dias.filter(dia => {
      const data = dataLocalINTEL(dia.data);
      return data.getMonth() === referencia.getMonth() &&
        data.getFullYear() === referencia.getFullYear() &&
        diaSemanaINTEL(data) === diaSemanaINTEL(referencia);
    });
    if (mesmoDiaMes.length >= 2 &&
        hojeDia.total >= Math.max(...mesmoDiaMes.map(dia => dia.total))) {
      destaque = "melhor " + NOMES_DIAS_INTEL[diaSemanaINTEL(referencia)] +
        " do mês até aqui";
    }
  }
  if (!destaque && diasSemana.length >= 2) {
    const melhor = [...diasSemana].sort((a, b) => b.total - a.total)[0];
    if (melhor.total > 0) {
      destaque = "melhor dia da semana: " +
        NOMES_DIAS_INTEL[diaSemanaINTEL(dataLocalINTEL(melhor.data))] +
        " (" + melhor.data.split("-").reverse().join("/") + ")";
    }
  }
  return {
    temHoje: Boolean(hojeDia),
    totalHoje: hojeDia ? hojeDia.total : 0,
    corridasHoje: hojeDia ? hojeDia.corridas : 0,
    gastosHoje,
    sobrouHoje: (hojeDia ? hojeDia.total : 0) - gastosHoje,
    totalSemana,
    gastosSemana,
    sobrouSemana: totalSemana - gastosSemana,
    diasTrabalhadosSemana: diasSemana.length,
    destaque
  };
}

// INTEL item 4: previsão do mês fechando pelo sobrou de
// verdade. Projeta o faturamento pela frequência real de
// dias trabalhados (mesma conta realista que já existia) e
// os gastos pela média de gasto por dia trabalhado do mês,
// nunca abaixo do que já foi gasto. Custos fixos ficam
// fora, como o Andre decidiu: aqui entram só os gastos
// lançados. Estimativa pelo histórico, nunca promessa.
function previsaoMesSobrouINTEL(lancamentos, gastos, hoje) {
  const referencia = hoje ? new Date(hoje) : new Date();
  referencia.setHours(0, 0, 0, 0);
  const mes = referencia.getMonth();
  const ano = referencia.getFullYear();
  const diasNoMes = new Date(ano, mes + 1, 0).getDate();
  const diasDecorridos = referencia.getDate();
  const inicioMes = new Date(ano, mes, 1);
  const diasMes = agruparDiasINTEL(lancamentos).filter(dia => {
    const data = dataLocalINTEL(dia.data);
    return data.getMonth() === mes && data.getFullYear() === ano &&
      data <= referencia;
  });
  const faturamentoMes = diasMes.reduce((soma, dia) => soma + dia.total, 0);
  const diasTrabalhados = diasMes.length;
  const gastosDoMes = (gastos || []).filter(gasto => {
    const data = gasto && dataLocalINTEL(gasto.data);
    return data && data.getMonth() === mes &&
      data.getFullYear() === ano && data <= referencia;
  });
  const gastosMes = gastosDoMes
    .reduce((soma, gasto) => soma + numeroSeguro(gasto.valor), 0);

  // MAT6 item 5: base histórica das 8 semanas antes do mês.
  // No começo do mês, 1-2 dias extrapolados explodiam a
  // projeção (R$ 300 no dia 1 -> R$ 9.300; pneu de R$ 1.000
  // em 2 dias -> R$ 15.500 de gastos). Agora o ritmo do mês
  // é misturado com o ritmo histórico, com peso crescente
  // conforme os dias trabalhados no mês aumentam.
  const inicioHistorico = new Date(inicioMes);
  inicioHistorico.setDate(inicioHistorico.getDate() - 56);
  const diasHistorico = agruparDiasINTEL(lancamentos).filter(dia => {
    const data = dataLocalINTEL(dia.data);
    return data >= inicioHistorico && data < inicioMes;
  });
  const gastosHistorico = (gastos || [])
    .filter(gasto => {
      const data = gasto && dataLocalINTEL(gasto.data);
      return data && data >= inicioHistorico && data < inicioMes;
    })
    .reduce((soma, gasto) => soma + numeroSeguro(gasto.valor), 0);
  const temHistorico = diasHistorico.length >= 7;
  const faturamentoHistorico = diasHistorico
    .reduce((soma, dia) => soma + dia.total, 0);
  // Janela observada: do primeiro dia histórico ao fim do
  // mês anterior, no máximo 56 dias (não conta tempo antes
  // de o motorista começar a lançar como folga).
  const janelaHistorica = temHistorico
    ? Math.min(56, Math.max(7, Math.round(
        (inicioMes - dataLocalINTEL(diasHistorico[0].data)) / 86400000
      )))
    : 0;
  const frequenciaHistorica = temHistorico
    ? Math.min(1, diasHistorico.length / janelaHistorica)
    : null;
  const mediaDiariaHistorica = temHistorico
    ? faturamentoHistorico / diasHistorico.length
    : null;
  const gastoPorDiaHistorico = temHistorico
    ? gastosHistorico / diasHistorico.length
    : null;

  if (!diasTrabalhados || faturamentoMes <= 0) {
    // Sem dia no mês ainda: com histórico, projeta pelo
    // ritmo conhecido; sem histórico, declara que aprende.
    if (temHistorico) {
      const diasPrevistosHist = Math.max(1, Math.round(
        frequenciaHistorica * diasNoMes
      ));
      const projFatHist = mediaDiariaHistorica * diasPrevistosHist;
      const projGastosHist = Math.max(
        gastosMes, gastoPorDiaHistorico * diasPrevistosHist
      );
      return {
        semDados: false,
        aprendendo: true,
        faturamentoMes, gastosMes, diasTrabalhados,
        diasPrevistos: diasPrevistosHist,
        projecaoFaturamento: projFatHist,
        projecaoGastos: projGastosHist,
        projecaoSobrou: projFatHist - projGastosHist,
        apertado: projFatHist - projGastosHist < projFatHist * 0.10,
        confianca: "baixa"
      };
    }
    return {
      semDados: true,
      aprendendo: true,
      faturamentoMes, gastosMes, diasTrabalhados,
      projecaoFaturamento: faturamentoMes,
      projecaoGastos: gastosMes,
      projecaoSobrou: faturamentoMes - gastosMes,
      apertado: false,
      confianca: "baixa"
    };
  }

  // Peso do mês corrente: 1 dia = 20%, 4 dias = 50%,
  // 8 dias = 67%. Sem histórico, o amortecimento da
  // projecaoMesRealista já segura o começo do mês.
  const pesoMes = diasTrabalhados / (diasTrabalhados + 4);
  const mediaDiariaMes = faturamentoMes / diasTrabalhados;
  let projecaoFaturamento;
  let diasPrevistos;
  if (temHistorico) {
    const mediaDiaria = mediaDiariaMes * pesoMes +
      mediaDiariaHistorica * (1 - pesoMes);
    const frequenciaMes = Math.min(1, diasTrabalhados / diasDecorridos);
    const frequencia = frequenciaMes * pesoMes +
      frequenciaHistorica * (1 - pesoMes);
    diasPrevistos = Math.min(diasNoMes, Math.max(
      diasTrabalhados, Math.round(frequencia * diasNoMes)
    ));
    projecaoFaturamento = Math.max(
      faturamentoMes, mediaDiaria * diasPrevistos
    );
  } else {
    projecaoFaturamento = projecaoMesRealista(
      faturamentoMes, diasTrabalhados, diasDecorridos, diasNoMes
    );
    diasPrevistos = mediaDiariaMes > 0
      ? Math.min(diasNoMes, Math.max(diasTrabalhados,
          Math.round(projecaoFaturamento / mediaDiariaMes)))
      : diasTrabalhados;
  }

  // MAT6 item 5: gasto único grande no começo do mês (pneu,
  // revisão) não se repete todo dia. Se o maior gasto é
  // mais de 40% dos gastos do mês e ainda há poucos dias,
  // ele entra uma vez só; o resto segue pela média diária.
  let gastoUnico = 0;
  let gastosRecorrentesMes = gastosMes;
  if (diasTrabalhados < 8 && gastosDoMes.length) {
    const maiorGasto = Math.max(
      ...gastosDoMes.map(gasto => numeroSeguro(gasto.valor))
    );
    if (maiorGasto > 0 && maiorGasto >= gastosMes * 0.4) {
      gastoUnico = maiorGasto;
      gastosRecorrentesMes = gastosMes - maiorGasto;
    }
  }
  let gastoPorDiaTrabalhado = gastosRecorrentesMes / diasTrabalhados;
  if (temHistorico) {
    gastoPorDiaTrabalhado = gastoPorDiaTrabalhado * pesoMes +
      gastoPorDiaHistorico * (1 - pesoMes);
  }
  const projecaoGastos = Math.max(
    gastosMes,
    gastoUnico + gastoPorDiaTrabalhado * diasPrevistos
  );
  const projecaoSobrou = projecaoFaturamento - projecaoGastos;
  return {
    semDados: false,
    aprendendo: diasTrabalhados < 3 && !temHistorico,
    faturamentoMes,
    gastosMes,
    diasTrabalhados,
    diasPrevistos,
    projecaoFaturamento,
    projecaoGastos,
    projecaoSobrou,
    apertado:
      projecaoSobrou < 0 ||
      (projecaoFaturamento > 0 &&
        projecaoSobrou < projecaoFaturamento * 0.10),
    confianca: diasTrabalhados >= 8 ? "média" : "baixa"
  };
}

// INTEL item 18: assistente com prioridades de verdade.
// Recebe os avisos candidatos (meta, ranking, gasto fora do
// padrão, vencimento, recorde) e devolve só o mais
// importante, com o Farol verde/amarelo/vermelho/neutro da
// classe dele. Um aviso por vez, sem pilha de cobrança.
function escolherAvisoAssistenteINTEL(candidatos) {
  const validos = (candidatos || []).filter(
    candidato => candidato && candidato.titulo
  );
  if (!validos.length) return null;
  const escolhido = [...validos].sort(
    (a, b) => numeroSeguro(b.prioridade) - numeroSeguro(a.prioridade)
  )[0];
  const farol =
    escolhido.classe === "assistente-verde" ? "verde"
    : escolhido.classe === "assistente-amarelo" ? "amarelo"
    : escolhido.classe === "assistente-vermelho" ? "vermelho"
    : "neutro";
  return { ...escolhido, farol };
}
// INTEL-FIM


// INTEL: lançamentos do próprio motorista (base de todas as
// contas de inteligência; nunca dado de outro motorista).
function minhasCorridasINTEL() {
  if (!usuarioAtual) return [];
  return (corridasFirebase || []).filter(
    item =>
      item &&
      (item.uid === usuarioAtual.uid || item.email === usuarioAtual.email)
  );
}

// INTEL itens 6 e 7: cartão "Inteligência MMS" na tela
// inicial, abaixo das origens. Mostra melhores dias/horários
// e qual origem rende mais, sempre com aviso quando ainda há
// poucos dados. Sem pressão e sem promessa de ganho.
function atualizarInteligenciaHome() {
  const caixaDias = document.getElementById("intelDias");
  const caixaHorarios = document.getElementById("intelHorarios");
  const caixaOrigens = document.getElementById("intelOrigens");
  // INTEL itens 19 e 16: perfil de trabalho e resumo do
  // dia/semana no mesmo cartão, junto de melhores dias.
  const caixaPerfil = document.getElementById("intelPerfil");
  const caixaResumo = document.getElementById("intelResumo");
  if (!caixaDias || !caixaHorarios || !caixaOrigens) return;
  if (!usuarioAtual) {
    caixaDias.innerText = "Entre para ver sua inteligência.";
    caixaHorarios.innerText = "";
    caixaOrigens.innerText = "";
    if (caixaPerfil) caixaPerfil.innerText = "";
    if (caixaResumo) caixaResumo.innerText = "";
    return;
  }
  const minhas = minhasCorridasINTEL();

  // INTEL item 6: melhores dias e horários.
  const dias = melhoresDiasHorariosINTEL(minhas);
  if (!dias.totalDias) {
    caixaDias.innerText =
      "🌱 Ainda estou aprendendo: lance seus dias e eu descubro seus melhores dias da semana.";
  } else if (dias.melhorDia) {
    // VISUAL item 7: mesma frase, dia e valores destacados.
    // Só entram nomes fixos e valores formatados, sem texto
    // digitado pelo usuário.
    let texto =
      `📅 Seu dia mais forte é <strong class="visual-destaque">${dias.melhorDia.nome}</strong> ` +
      `(média de <strong class="visual-valor">${formatarMoeda(dias.melhorDia.mediaDia)}</strong> em ${dias.melhorDia.dias} dias` +
      (dias.melhorDia.ganhoHora !== null
        ? `, <strong class="visual-valor">${formatarMoeda(dias.melhorDia.ganhoHora)}/h</strong>`
        : "") +
      `).`;
    if (dias.piorDia && dias.piorDia.diaSemana !== dias.melhorDia.diaSemana) {
      texto +=
        ` O mais fraco é <strong class="visual-destaque">${dias.piorDia.nome}</strong> ` +
        `(média de <strong class="visual-valor">${formatarMoeda(dias.piorDia.mediaDia)}</strong>).`;
    }
    caixaDias.innerHTML = texto;
  } else {
    caixaDias.innerText =
      `🌱 Ainda estou aprendendo seus dias: ${dias.totalDias} dia(s) lançado(s). ` +
      "Com 3 dias de cada dia da semana, eu aponto o mais forte sem chutar.";
  }
  if (dias.melhorFaixa) {
    // VISUAL item 7: faixa e ganho/hora destacados.
    caixaHorarios.innerHTML =
      `⏰ Começando de <strong class="visual-destaque">${dias.melhorFaixa.nome}</strong>, seu ganho é de ` +
      `<strong class="visual-valor">${formatarMoeda(dias.melhorFaixa.ganhoHora)}/h</strong> ` +
      `(${dias.melhorFaixa.dias} dias com horário).`;
  } else if (dias.diasComHorario > 0) {
    caixaHorarios.innerText =
      `⏰ ${dias.diasComHorario} dia(s) com horário lançado(s). ` +
      "Continue informando começo e fim para eu descobrir seu melhor horário.";
  } else {
    caixaHorarios.innerText =
      "⏰ Informe o horário de começo e fim no lançamento para eu descobrir seu melhor horário.";
  }

  // INTEL item 7: qual origem rende mais nas últimas 4 semanas.
  const rendimento = rendimentoOrigensINTEL(minhas, new Date());
  if (!rendimento.origens.length) {
    caixaOrigens.innerText =
      "💰 Sem lançamentos nas últimas 4 semanas para comparar Uber, 99 e Particular.";
  } else {
  // VISUAL item 7: cada origem vira uma linha com nome de um
  // lado e valores alinhados do outro; a que rende mais por
  // hora ganha destaque verde. Mesmos números de antes.
  const linhas = rendimento.origens.map(grupo => {
    let valores = `<strong class="visual-valor">${formatarMoeda(grupo.total)}</strong>`;
    if (grupo.porCorrida !== null) {
      valores += ` • ${formatarMoeda(grupo.porCorrida)}/corrida`;
    }
    if (grupo.ganhoHora !== null) {
      // MAT6 item 2: estimativa de turno compartilhado é
      // marcada na própria linha, não vira conclusão.
      valores += ` • ${formatarMoeda(grupo.ganhoHora)}/h` +
        (grupo.ganhoHoraEstimado ? " (estimativa)" : "");
    }
    const vencedora =
      rendimento.melhorPorHora &&
      rendimento.melhorPorHora.origem === grupo.origem;
    return `<div class="visual-origem-linha${vencedora ? " visual-origem-vencedora" : ""}">` +
      `<span class="visual-origem-nome">${grupo.origem}</span>` +
      `<span class="visual-origem-valores">${valores}</span></div>`;
  });
  let textoOrigens = linhas.join("");
  if (rendimento.melhorPorHora) {
    textoOrigens +=
      `<p class="visual-intel-nota">🏆 Por hora, <strong class="visual-destaque-verde">${rendimento.melhorPorHora.origem}</strong> rende mais ` +
      `nos seus lançamentos (<strong class="visual-valor">${formatarMoeda(rendimento.melhorPorHora.ganhoHora)}/h</strong>).</p>`;
  } else {
    textoOrigens +=
      '<p class="visual-intel-nota">🌱 Ainda faltam dias com horário para dizer qual origem rende mais por hora.</p>';
  }
  if (rendimento.algumAproximado) {
    textoOrigens +=
      '<p class="visual-intel-nota">ℹ️ Quando duas origens dividem o mesmo horário, o ganho/hora é estimativa e não decide qual rende mais. Com turnos separados por origem, a conta usa as horas reais de cada uma.</p>';
  }
  caixaOrigens.innerHTML = textoOrigens;
  }

  // INTEL item 19: seu padrão de trabalho, montado sozinho
  // pelo histórico. Poucas semanas = ainda aprendendo.
  if (caixaPerfil) {
    const perfil = perfilTrabalhoINTEL(minhas, new Date());
    if (!perfil.totalDias) {
      caixaPerfil.innerText =
        "🌱 Lance seus dias e eu monto seu padrão de trabalho sozinho.";
    } else if (!perfil.suficiente) {
      caixaPerfil.innerText =
        `🌱 Ainda estou aprendendo seu padrão: ${perfil.totalDias} dia(s) lançado(s), ` +
        `${perfil.semanasObservadas} semana(s) completa(s). Com 3 semanas eu aponto seus dias típicos sem chutar.`;
    } else {
      const nomes = lista =>
        lista.map(d => NOMES_DIAS_INTEL[d]).join(", ");
      let textoPerfil =
        `🗓️ Você costuma trabalhar ${perfil.diasTipicosSemana.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} dias por semana` +
        (perfil.diasTipicos.length
          ? `, principalmente ${nomes(perfil.diasTipicos)}`
          : "") +
        (perfil.diasFolgaTipicos.length
          ? `. Folga típica: ${nomes(perfil.diasFolgaTipicos)}`
          : "") +
        ".";
      if (perfil.horasPorDia !== null) {
        textoPerfil +=
          ` Média de ${perfil.horasPorDia.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}h por dia trabalhado.`;
      }
      if (perfil.origemPrincipal) {
        textoPerfil +=
          ` Origem principal nas últimas 4 semanas: ${perfil.origemPrincipal.origem} (${perfil.origemPrincipal.percentual}% do total).`;
      }
      caixaPerfil.innerText = textoPerfil;
    }
  }

  // INTEL item 16: resumo de fim de dia e de semana, curto
  // e verdadeiro, sem repetir valor de ontem como sugestão.
  if (caixaResumo) {
    const meusGastosResumo = (gastosFirebase || []).filter(
      gasto => gasto && (!gasto.uid || gasto.uid === usuarioAtual.uid)
    );
    const resumo = resumoDiaSemanaINTEL(minhas, meusGastosResumo, new Date());
    if (!resumo.temHoje && resumo.totalSemana <= 0) {
      caixaResumo.innerText =
        "📋 Lance o dia de hoje e eu fecho seu resumo aqui.";
    } else {
      let textoResumo = resumo.temHoje
        ? `📋 Hoje: ${formatarMoeda(resumo.totalHoje)} em ${resumo.corridasHoje} corrida(s), ` +
          `sobrou ${formatarMoeda(resumo.sobrouHoje)} depois dos gastos de hoje. `
        : "📋 Hoje ainda sem lançamento. ";
      textoResumo +=
        `Semana: ${formatarMoeda(resumo.totalSemana)} em ${resumo.diasTrabalhadosSemana} dia(s), ` +
        `sobrou ${formatarMoeda(resumo.sobrouSemana)} depois dos gastos da semana.`;
      if (resumo.destaque) {
        textoResumo += ` Destaque: ${resumo.destaque}.`;
      }
      caixaResumo.innerText = textoResumo;
    }
  }
}


// B9: corridas precisam ser número inteiro maior ou igual a zero.
function corridasValidas(valor) {
  if (valor === "" || valor === null || valor === undefined) return true;
  const numero = Number(valor);
  return Number.isFinite(numero) && numero >= 0 && Number.isInteger(numero);
}

// B11 (23/12/2026): função da jornada manual removida junto com o cronômetro;
// a virada da noite continua tratada no ganho por hora (C13).

function usuarioEhAdmin() {
  return (
    dadosUsuario &&
    (
      dadosUsuario.papel === "admin" ||
      dadosUsuario.status === "admin"
    )
  );
}

function aplicarPrivacidadeMenus() {
  let botaoAdminMais = document.getElementById("botaoAdminMais");

  if (botaoAdminMais) {
    botaoAdminMais.style.display = usuarioEhAdmin() ? "block" : "none";
  }
}

function mostrarStatusLogin(texto) {
  let card = document.querySelector("#loginTela .card");

  if (!card) return;

  let status = document.getElementById("statusLogin");

  if (!status) {
    status = document.createElement("p");
    status.id = "statusLogin";
    status.className = "subtitulo";
    card.appendChild(status);
  }

  status.innerText = texto;
}

async function cadastrar() {
  let email = document.getElementById("emailLogin").value.trim();
  let senha = document.getElementById("senhaLogin").value;

  if (!email || !senha) {
    alert("Digite email e senha");
    return;
  }

  try {
    let credencial = await createUserWithEmailAndPassword(
      auth,
      email,
      senha
    );

    // CADASTRO-DIRETO (02/01/2027): conta nova nasce ativa,
    // sem aguardar aprovação do admin.
    await setDoc(
      doc(db, "usuarios", credencial.user.uid),
      {
        email,
        status: "ativo",
        papel: "motorista",
        metaSemanal: 0,
        criadoEm: serverTimestamp()
      }
    );

    alert("Conta criada! Você já pode usar o MMS.");
  } catch (erro) {
    alert(erro.message);
  }
}

function entrar() {
  let email = document.getElementById("emailLogin").value.trim();
  let senha = document.getElementById("senhaLogin").value;

  signInWithEmailAndPassword(auth, email, senha)
    .catch(erro => alert(erro.message));
}
async function recuperarSenha() {
  let email = document.getElementById("emailLogin").value.trim();

  if (!email) {
    alert("Digite seu email para recuperar a senha.");
    return;
  }

  try {
    await sendPasswordResetEmail(auth, email);

    alert(
      "📧 Enviamos um email para redefinir sua senha. Verifique sua caixa de entrada."
    );
  } catch (erro) {
    console.error(erro);
    alert("Erro ao enviar recuperação de senha.");
  }
}

function sair() {
  signOut(auth);
}

onAuthStateChanged(auth, async usuario => {
  usuarioAtual = usuario;

  let menu = document.getElementById("menuApp");
  let usuarioLogado = document.getElementById("usuarioLogado");

  if (pararSincronia) {
    pararSincronia();
    pararSincronia = null;
  }
  // SEG: para também a escuta do ranking público e limpa o
  // estado, para não misturar contas no mesmo aparelho.
  if (pararSincroniaPublico) {
    pararSincroniaPublico();
    pararSincroniaPublico = null;
  }
  rankingPublicoDocs = [];
  assinaturaPublicoSEG = "";

  if (!usuario) {
    if (menu) {
      menu.style.display = "none";
    }

    aplicarPrivacidadeMenus();
    abrirTela("loginTela");
    return;
  }

  let usuarioRef = doc(db, "usuarios", usuario.uid);
  let usuarioSnap = await getDoc(usuarioRef);

  if (!usuarioSnap.exists()) {
    // CADASTRO-DIRETO: ficha faltante também nasce ativa.
    await setDoc(usuarioRef, {
      email: usuario.email,
      status: "ativo",
      papel: "motorista",
      metaSemanal: 0,
      criadoEm: serverTimestamp()
    });

    dadosUsuario = {
      email: usuario.email,
      status: "ativo",
      papel: "motorista",
      metaSemanal: 0
    };
  } else {
    dadosUsuario = usuarioSnap.data();
  }

  // CADASTRO-DIRETO: pendente antigo entra direto também;
  // só bloqueado (ou status desconhecido) fica na tela de login.
  if (
    dadosUsuario.status !== "ativo" &&
    dadosUsuario.status !== "admin" &&
    dadosUsuario.status !== "pendente"
  ) {
    if (menu) {
      menu.style.display = "none";
    }

    aplicarPrivacidadeMenus();

    mostrarStatusLogin(
      dadosUsuario.status === "bloqueado"
        ? "🚫 Sua conta está bloqueada. Fale com o administrador."
        : "⚠️ Não consegui liberar sua conta. Fale com o administrador."
    );

    abrirTela("loginTela");

    return;
  }

  if (menu) {
    menu.style.display = "flex";
  }

  aplicarPrivacidadeMenus();

  if (usuarioLogado) {
    let nome = usuario.email.split("@")[0];

usuarioLogado.innerText =
  `👋 Bem-vindo, ${nome}`;
  }

  mostrarStatusLogin("");

  // G9: meta antiga (localStorage) migra para a conta, sem
  // travar a abertura da home se estiver sem conexão.
  migrarConfigGastosG9();

  abrirTela("home");

  // ENXUGAR-FIX: Chart.js pré-carrega em segundo plano,
  // sem travar a Home, para linha e pizza já nascerem
  // prontas ao abrir o Gráfico.
  preCarregarChartENXUGAR();

  iniciarSincronia();

  // COMPARACAO-FIX2: se for admin, traz de volta para a
  // comparação quem já lançava antes da segurança e ainda
  // não abriu o MMS novo. Roda em segundo plano, sem travar.
  migrarRankingPublicoAdminCOMPARACAO();

  // GRUPOS: ficha e grupo se reconciliam ao abrir (aceito
  // pelo dono entra sozinho) e o admin migra grupos antigos
  // sem e-mail. Em segundo plano, sem travar a Home.
  reconciliarGrupoGRUPOS();
  migrarGruposAdminGRUPOS();
});

// SEG: grava/atualiza o próprio documento público. Só escreve
// quando algo mudou (assinatura), para não gastar escrita à toa.
// Se as regras novas ainda não foram publicadas, a escrita é
// barrada e tentamos de novo no próximo carregamento, sem
// travar o app: os dados próprios continuam funcionando.
async function sincronizarRankingPublicoSEG(forcar) {
  if (!usuarioAtual || !dadosUsuario) return;
  const nome = dadosUsuario.nomeExibicao ||
    (usuarioAtual.email ? usuarioAtual.email.split("@")[0] : "Motorista");
  const documento = montarDocumentoRankingPublicoSEG({
    uid: usuarioAtual.uid,
    nomeExibicao: nome,
    grupoId: dadosUsuario.grupoId || "",
    metaSemanal: dadosUsuario.metaSemanal || 0,
    corridas: corridasFirebase
  });
  const assinatura = JSON.stringify(documento);
  if (!forcar && assinatura === assinaturaPublicoSEG) return;
  try {
    await setDoc(doc(db, "rankingPublico", usuarioAtual.uid), {
      ...documento,
      atualizadoEm: serverTimestamp()
    });
    assinaturaPublicoSEG = assinatura;
  } catch (erro) {
    console.warn("SEG: ranking público ainda não gravou (regras novas pendentes?):", erro);
  }
}

// COMPARACAO-FIX: ranking da semana atual com TODOS os
// motoristas que têm rankingPublico (comparação geral), sem
// esconder quem é de outro grupo ou não tem grupo. Antes,
// sem grupo o ranking era zerado e os outros sumiam. A
// entrada própria entra mesmo antes de o documento público
// voltar do servidor.
function atualizarRankingPublicoSEG() {
  const chaveAtual = chaveSemanaSEG(chaveDataLocal(new Date()));
  const comparacao = comparacaoSemanaCOMPARACAO(
    rankingPublicoDocs, chaveAtual,
    (dadosUsuario && dadosUsuario.grupoId) || "",
    usuarioAtual ? usuarioAtual.uid : ""
  );
  ranking = usuarioAtual
    ? mesclarRankingGraficoSEG(
        comparacao.geral,
        entradaPropriaGraficoSEG(
          corridasFirebase.filter(
            item => item && chaveSemanaSEG(item.data) === chaveAtual
          ),
          usuarioAtual.uid,
          (dadosUsuario && dadosUsuario.nomeExibicao) ||
            (usuarioAtual.email ? usuarioAtual.email.split("@")[0] : "Motorista")
        )
      )
    : comparacao.geral;
  // ENXUGAR: documento público novo redesenha só o que está
  // aberto (comparação protegida: Gráfico aberto recarrega a
  // semana na hora; o resto fica pendente para ao abrir).
  pedirAtualizacaoENXUGAR([
    "ranking", "campeonato", "rankingMetas",
    "lider", "assistente", "hall", "grupo"
  ]);
  if (telaAtualENXUGAR === "graficoTela") {
    carregarSemanaGrafico();
  } else if (telaAtualENXUGAR === "adicionarGrupoTela") {
    desenharAdicionarGrupoGRUPOS();
  } else {
    pendentesENXUGAR.add("grafico");
    pendentesENXUGAR.add("historicoCards");
  }
}

// COMPARACAO-FIX2: migração automática pelo admin, uma vez
// por abertura do app. Lê usuarios e corridas (o admin já
// podia ler os dois, é o mesmo acesso do backup) e cria o
// documento público mínimo de quem ainda não tem, para a
// comparação voltar a mostrar quem já lançava antes da
// segurança, mesmo de folga. Não sobrescreve documento
// existente e não expõe e-mail nem lançamento alheio: só
// nome, grupo, meta e totais por semana.
// Precisa da regra nova do rankingPublico permitindo o admin
// criar o documento de outro motorista (arquivo
// firestore-regras-comparacao.txt). Sem a regra, a escrita é
// barrada, nada quebra e tenta de novo na próxima abertura.
let migracaoComparacaoTentada = false;
// ENXUGAR top 5 (item 13): migração do admin roda uma vez e
// guarda a marca neste aparelho; botão manual no card Admin
// roda de novo quando entrar motorista antigo. A comparação
// continua protegida: a migração não foi apagada.
function marcaMigracaoENXUGAR(nome) {
  return "mmsMigracaoENXUGAR:" + nome + ":" +
    (usuarioAtual ? usuarioAtual.uid : "");
}
function migracaoJaFeitaENXUGAR(nome) {
  try { return localStorage.getItem(marcaMigracaoENXUGAR(nome)) === "1"; }
  catch (erroMarca) { return false; }
}
function marcarMigracaoFeitaENXUGAR(nome) {
  try { localStorage.setItem(marcaMigracaoENXUGAR(nome), "1"); }
  catch (erroMarca) { /* sem marca, tenta de novo na próxima */ }
}
async function migrarRankingPublicoAdminCOMPARACAO(forcarENXUGAR) {
  if (!usuarioEhAdmin()) return { criados: 0, barrados: 0 };
  if (!forcarENXUGAR &&
      (migracaoComparacaoTentada || migracaoJaFeitaENXUGAR("comparacao"))) {
    return { criados: 0, barrados: 0, jaFeita: true };
  }
  migracaoComparacaoTentada = true;
  try {
    const [usuariosSnap, corridasSnap, publicosSnap] = await Promise.all([
      getDocs(collection(db, "usuarios")),
      getDocs(collection(db, "corridas")),
      getDocs(collection(db, "rankingPublico"))
    ]);
    const usuarios = [];
    usuariosSnap.forEach(docSnap => usuarios.push({ id: docSnap.id, ...docSnap.data() }));
    const corridas = [];
    corridasSnap.forEach(docSnap => corridas.push({ id: docSnap.id, ...docSnap.data() }));
    const existentes = [];
    publicosSnap.forEach(docSnap => existentes.push({ id: docSnap.id, ...docSnap.data() }));
    const documentos = montarDocumentosMigracaoCOMPARACAO(
      usuarios, corridas, existentes, new Date()
    );
    let criados = 0;
    let barrados = 0;
    for (const documento of documentos) {
      try {
        await setDoc(doc(db, "rankingPublico", documento.uid), {
          ...documento,
          atualizadoEm: serverTimestamp()
        });
        criados++;
      } catch (erroDoc) {
        barrados++;
        console.warn("COMPARACAO-FIX2: documento público não criado para", documento.uid, erroDoc);
      }
    }
    if (documentos.length) {
    }
    // ENXUGAR: só marca como feita se nada foi barrado; com
    // barreira (regra pendente), tenta de novo na próxima abertura.
    if (barrados === 0) marcarMigracaoFeitaENXUGAR("comparacao");
    return { criados, barrados };
  } catch (erro) {
    console.warn("COMPARACAO-FIX2: migração do ranking público não rodou:", erro);
    return { criados: 0, barrados: 0, erro: true };
  }
}
// ENXUGAR: botão manual do admin para rodar as migrações de
// novo (motorista antigo que voltou, por exemplo).
async function rodarMigracoesAdminENXUGAR() {
  if (!usuarioEhAdmin()) { alert("Acesso restrito ao admin."); return; }
  const comparacao = await migrarRankingPublicoAdminCOMPARACAO(true);
  const grupos = await migrarGruposAdminGRUPOS(true);
  atualizarTudo();
  alert(
    "Migrações rodadas. Comparação: " + comparacao.criados +
    " documento(s) criado(s)" +
    (comparacao.barrados ? ", " + comparacao.barrados + " barrado(s)" : "") +
    ". Grupos: " + ((grupos && grupos.migrados) || 0) + " migrado(s)."
  );
}

function iniciarSincronia() {
  // SEG: corridas agora são consultadas só do próprio usuário
  // (where uid), nunca a coleção inteira.
  pararSincronia = onSnapshot(
    query(collection(db, "corridas"), where("uid", "==", usuarioAtual.uid)),
    snapshot => {
      let minhasCorridas = [];
      snapshot.forEach(docSnap => {
        let corrida = { id: docSnap.id, ...docSnap.data() };
        if (corrida.nome && corrida.valor && corrida.data) {
          minhasCorridas.push(corrida);
        }
      });
      corridasFirebase = minhasCorridas;
      // SEG: lançamento criado/editado/excluído atualiza o
      // documento público automaticamente.
      sincronizarRankingPublicoSEG();
      // ENXUGAR: uma passada só; histórico/comparativo/ranking
      // de metas entram como blocos (abertos ou pendentes).
      atualizarTudo();
    },
    erro => console.error("SEG: erro ao ouvir corridas próprias:", erro)
  );

  // SEG: ranking lê só a coleção pública mínima.
  pararSincroniaPublico = onSnapshot(
    collection(db, "rankingPublico"),
    snapshot => {
      rankingPublicoDocs = [];
      snapshot.forEach(docSnap => {
        rankingPublicoDocs.push({ id: docSnap.id, ...docSnap.data() });
      });
      atualizarRankingPublicoSEG();
    },
    erro => console.warn("SEG: ranking público indisponível (regras novas pendentes?):", erro)
  );
}

// ENXUGAR: função morta montarRanking removida (sem nenhum uso).


// SEG: ranking de metas a partir dos documentos públicos.
// Antes lia usuarios (e-mail e meta de todos) e corridas de
// todos; agora mostra nome de exibição, nunca e-mail alheio.
// Motorista antigo sem documento público entra no ranking
// quando abrir o app e lançar/editar algo (documento é criado
// na sincronização), sem quebrar a tela.
async function atualizarRankingMetas() {
  let lista = document.getElementById("rankingMetas");
  if (!lista) return;
  lista.innerHTML = "";

  const chaveAtual = chaveSemanaSEG(chaveDataLocal(new Date()));
  const grupoId = (dadosUsuario && dadosUsuario.grupoId) || "";
  let rankingTemp = [];

  for (const docPublico of rankingPublicoDocs) {
    if (grupoId && docPublico.grupoId !== grupoId) continue;
    const meta = numeroSeguro(docPublico.metaSemanal);
    if (!meta || meta <= 0) continue;
    const semana = (docPublico.semanas || {})[chaveAtual];
    const total = semana ? numeroSeguro(semana.total) : 0;
    rankingTemp.push({
      uid: docPublico.uid || docPublico.id || "",
      nome: docPublico.nomeExibicao || "Motorista",
      progresso: Math.round((total / meta) * 100),
      total,
      meta
    });
  }

  const escopoMetas = document.getElementById("escopoRankingMetas");
  if (escopoMetas) {
    escopoMetas.textContent = grupoId
      ? "Meu grupo — " + ((dadosUsuario && dadosUsuario.grupoNome) || "minha turma")
      : "Geral — todos os motoristas do MMS";
  }
  rankingTemp.sort((a, b) => b.progresso - a.progresso);
  rankingMetas = rankingTemp;

  rankingTemp.forEach((item, index) => {
    let medalha = `${index + 1}º`;
    if (index === 0) medalha = "🥇";
    if (index === 1) medalha = "🥈";
    if (index === 2) medalha = "🥉";
    lista.innerHTML += `
      <li>
        <div class="posicao">
          ${medalha} ${item.nome}
        </div>
        <br>
        <div class="valor">
          🎯 ${item.progresso}%
        </div>
        <div>
          💰 ${formatarMoeda(item.total)} de ${formatarMoeda(item.meta)}
        </div>
      </li>
    `;
  });
}
async function adicionar() {
  if (!usuarioAtual) {
    alert("Faça login primeiro");
    return;
  }

  if (
    !dadosUsuario ||
    (
      dadosUsuario.status !== "ativo" &&
      dadosUsuario.status !== "admin" &&
      dadosUsuario.status !== "pendente"
    )
  ) {
    alert("Sua conta está bloqueada. Fale com o administrador.");
    return;
  }

  let nome =
    dadosUsuario.nomeExibicao ||
    usuarioAtual.displayName ||
    usuarioAtual.email ||
    "Motorista";

  let valor =
    Number(document.getElementById("valor").value);

  let corridas =
    Number(document.getElementById("corridas").value);

  let origem =
    document.getElementById("origem").value;

  let data =
    document.getElementById("data").value;

  // TURNOS: turnos do dia, opcionais. Um valor só no
  // lançamento; as horas somam só os turnos, sem a pausa.
  const validacaoTurnos = validarTurnosTURNOS(
    lerTurnosFormularioTURNOS()
  );
  if (!validacaoTurnos.ok) {
    alert(validacaoTurnos.erro);
    return;
  }
  const turnosDia = validacaoTurnos.turnos;
  // TURNOS: começo/fim antigos guardam o primeiro começo e
  // o último término, para versão antiga do app não quebrar.
  const horaInicioDia = turnosDia.length ? turnosDia[0].inicio : "";
  const horaTerminoDia = turnosDia.length
    ? turnosDia[turnosDia.length - 1].termino
    : "";

  if (valor <= 0 || !data) {
    alert("Preencha valor e data");
    return;
  }

  // B9: corridas nunca negativas nem quebradas.
  if (!corridasValidas(document.getElementById("corridas").value)) {
    alert("O número de corridas precisa ser inteiro e maior ou igual a zero");
    return;
  }

  try {
    if (editandoId) {
      await updateDoc(doc(db, "corridas", editandoId), {
        nome,
        valor,
        corridas,
        data,
        origem,
        horaInicioDia,
        horaTerminoDia,
        turnosDia,
        uid: usuarioAtual.uid,
        email: usuarioAtual.email
      });

      alert("✏️ Corrida editada!");
      editandoId = null;
    } else {
      await addDoc(collection(db, "corridas"), {
        nome,
        valor,
        corridas,
        data,
        origem,
        horaInicioDia,
        horaTerminoDia,
        turnosDia,
        uid: usuarioAtual.uid,
        email: usuarioAtual.email,
        criadoEm: new Date().toISOString()
      });
    }

    limparCampos();
  } catch (erro) {
    console.error(erro);
    alert("Erro ao salvar");
  }
}

function editarCorrida(id) {
  let corrida = corridasFirebase.find(item => item.id === id);

  if (!corrida) return;

  document.getElementById("valor").value = corrida.valor;
  document.getElementById("corridas").value = corrida.corridas || 0;
  document.getElementById("origem").value = corrida.origem || "Uber";
  document.getElementById("data").value = corrida.data;
  // TURNOS: edição carrega os turnos salvos; lançamento
  // antigo de um turno só e sem horário também funcionam.
  desenharTurnosFormularioTURNOS(turnosDoLancamentoTURNOS(corrida));

  editandoId = id;
  let botaoSalvarCorrida =
  document.getElementById("botaoSalvarCorrida");

if (botaoSalvarCorrida) {
  botaoSalvarCorrida.innerText =
    "Salvar edição";
}

  abrirTela("novaCorridaTela");
}

async function excluirCorrida(id) {
  if (!confirm("Deseja excluir esta corrida?")) return;

  try {
    await deleteDoc(doc(db, "corridas", id));
  } catch (erro) {
    console.error(erro);
    alert("Erro ao excluir");
  }
}
async function salvarMeta() {
  if (!usuarioAtual) return;

  let meta = Number(document.getElementById("metaSemanal").value);

  if (!meta || meta <= 0) {
    alert("Digite uma meta válida");
    return;
  }

  try {
    await updateDoc(doc(db, "usuarios", usuarioAtual.uid), {
      metaSemanal: meta
    });

    dadosUsuario.metaSemanal = meta;

    // SEG: meta nova entra no documento público.
    sincronizarRankingPublicoSEG(true);
    atualizarMetas();
    atualizarRankingMetas();
    atualizarMelhorDia();
    atualizarPiorDia();

    alert("🎯 Meta salva!");
  } catch (erro) {
    console.error(erro);
    alert("Erro ao salvar meta");
  }
}
window.salvarNomeExibicao = async function() {
  if (!usuarioAtual) return;

  let input =
    document.getElementById("nomeExibicao");

  if (!input) return;

  let nome =
    input.value.trim();

  if (!nome) {
    alert("Digite um nome de exibição.");
    return;
  }

  try {
    await setDoc(
      doc(db, "usuarios", usuarioAtual.uid),
      {
        nomeExibicao: nome,
        email: usuarioAtual.email
      },
      { merge: true }
    );

    dadosUsuario = {
      ...(dadosUsuario || {}),
      nomeExibicao: nome
    };

    // SEG: nome novo entra no documento público.
    sincronizarRankingPublicoSEG(true);
    alert("Nome de exibição salvo com sucesso!");

    atualizarTudo();

  } catch (erro) {
    console.error(erro);
    alert("Erro ao salvar nome de exibição.");
  }
};

function atualizarMetas() {
  if (!usuarioAtual) return;

  let atualEl = document.getElementById("valorMetaAtual");
  let totalEl = document.getElementById("valorMetaTotal");
  let progressoEl = document.getElementById("progressoMeta");
  let inputMeta = document.getElementById("metaSemanal");
  let barraMetaTela = document.getElementById("barraMetaTela");
  let faltaMetaTexto = document.getElementById("faltaMetaTexto");

  if (!atualEl || !totalEl || !progressoEl) return;

  let minhasSemana = corridasFirebase.filter(item =>
    (
      item.uid === usuarioAtual.uid ||
      item.email === usuarioAtual.email
    ) &&
    estaNaSemanaAtual(item.data)
  );

  let totalAtual = minhasSemana.reduce(
    (soma, item) => soma + Number(item.valor || 0),
    0
  );

  let meta = Number((dadosUsuario && dadosUsuario.metaSemanal) || 0);

  if (inputMeta && meta > 0) {
    inputMeta.value = meta;
  }

  atualEl.innerText = formatarMoeda(totalAtual);
  totalEl.innerText = formatarMoeda(meta);

  let progresso = 0;

  if (meta > 0) {
    progresso = Math.min(
      150,
      Math.round((totalAtual / meta) * 100)
    );
  }

  let progressoVisual = Math.min(progresso, 100);

  progressoEl.innerText = `${progressoVisual}%`;

  if (barraMetaTela) {
    barraMetaTela.style.width = `${progressoVisual}%`;
  }

  if (faltaMetaTexto) {
    if (meta > 0) {
      let falta = Math.max(0, meta - totalAtual);

      faltaMetaTexto.innerText =
        falta > 0
          ? `Faltam ${formatarMoeda(falta)} para atingir sua meta`
          : "🎉 Meta semanal alcançada!";
    } else {
      faltaMetaTexto.innerText = "Defina uma meta para começar";
    }
  }

  let totalCorridasSemana = minhasSemana.reduce(
    (soma, item) => soma + Number(item.corridas || 0),
    0
  );

  let mediaCorrida = 0;

  if (totalCorridasSemana > 0) {
    mediaCorrida = totalAtual / totalCorridasSemana;
  }

  let totalCorridasEl = document.getElementById("insightTotalCorridas");
  let mediaCorridaEl = document.getElementById("insightMediaCorrida");

  if (totalCorridasEl) {
    totalCorridasEl.innerText = totalCorridasSemana;
  }

  if (mediaCorridaEl) {
    mediaCorridaEl.innerText = formatarMoeda(mediaCorrida);
  }

  let diasTrabalhados = new Set(
    minhasSemana.map(item => item.data)
  ).size;

  let mediaDiaria = 0;

  if (diasTrabalhados > 0) {
    mediaDiaria = totalAtual / diasTrabalhados;
  }

  let mediaDiariaEl = document.getElementById("insightMediaDiaria");

  if (mediaDiariaEl) {
    mediaDiariaEl.innerText = formatarMoeda(mediaDiaria);
  }
}
function atualizarMetaReal() {

  if (!usuarioAtual) return;

  let meta =
    Number(
      (dadosUsuario?.metaSemanal || 0)
    );

  let minhasSemana =
    corridasFirebase.filter(item =>
      (
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email
      ) &&
      estaNaSemanaAtual(item.data)
    );

  let faturamento =
    minhasSemana.reduce(
      (soma, item) =>
        soma + Number(item.valor || 0),
      0
    );

 let gastosSemana =
  gastosFirebase
    .filter(item =>
      (
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email
      ) &&
      estaNaSemanaAtual(item.data)
    )
    .reduce(
      (soma, item) =>
        soma + Number(item.valor || 0),
      0
    );

  // MAT6 item 1 (decisão do Andre, 01/01/2027): meta é
  // FATURAMENTO semanal desejado. Gastos NÃO somam por
  // cima da meta em nenhum lugar; a linha de gastos do
  // cartão é só informação.
  let faltam =
    Math.max(
      0,
      meta - faturamento
    );

  let hoje = new Date();

  // INTEL item 1: divide pelo que falta nos dias que o
  // motorista costuma trabalhar (padrão histórico), não nos
  // dias de calendário. Sem padrão suficiente, usa o
  // calendário como antes.
  let jaTrabalhouHojeMeta = minhasSemana.some(
    item => item.data === chaveDataLocal(hoje)
  );
  let restantesIntel = diasEsperadosRestantesINTEL(
    padraoTrabalhoINTEL(minhasCorridasINTEL(), hoje),
    hoje,
    jaTrabalhouHojeMeta
  );
  let diasRestantes = restantesIntel.dias;

  // MAT6 item 4: mesmo piso de 1 dia da falta por dia — o
  // valor por dia nunca pede mais que a falta inteira.
  let divisorMeta = restantesIntel.calendario > 0
    ? Math.max(1, diasRestantes)
    : diasRestantes;
  let porDia =
    divisorMeta > 0 ? Math.min(faltam, faltam / divisorMeta) : 0;

  document.getElementById(
    "metaRealDesejada"
  ).innerText =
    formatarMoeda(meta);

  document.getElementById(
    "metaRealGastos"
  ).innerText =
    formatarMoeda(gastosSemana);

  document.getElementById(
    "metaRealFaturamento"
  ).innerText =
    formatarMoeda(faturamento);

  document.getElementById(
    "metaRealFaltam"
  ).innerText =
    formatarMoeda(faltam);

  document.getElementById(
    "metaRealPorDia"
  ).innerText =
    formatarMoeda(porDia);

  let status =
    document.getElementById(
      "metaRealStatus"
    );

  if (faltam <= 0) {
    status.innerText =
      "🏆 Meta de faturamento alcançada!";
  } else {
    status.innerText = restantesIntel.peloPadrao
      ? `🚖 Nos seus dias normais de trabalho até domingo, são cerca de ${formatarMoeda(porDia)} por dia trabalhado.`
      : `🚖 Restam ${diasRestantes} dia(s) para concluir a meta.`;
  }

}

function atualizarMelhorDia() {
  let nomeEl = document.getElementById("melhorDiaNome");
  let valorEl = document.getElementById("melhorDiaValor");

  if (!nomeEl || !valorEl || !usuarioAtual) return;

  let mapa = {};

  corridasFirebase
    .filter(item =>
      (
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email
      ) &&
      estaNaSemanaAtual(item.data)
    )
    .forEach(item => {
      if (!mapa[item.data]) {
        mapa[item.data] = { valor: 0 };
      }

      mapa[item.data].valor += Number(item.valor || 0);
    });

  let melhorData = null;

  Object.keys(mapa).forEach(data => {
    if (!melhorData || mapa[data].valor > mapa[melhorData].valor) {
      melhorData = data;
    }
  });

  if (!melhorData) {
    nomeEl.innerText = "-";
    valorEl.innerText = formatarMoeda(0);
    return;
  }

  let dataObj = new Date(melhorData + "T00:00:00");

  nomeEl.innerText = dataObj.toLocaleDateString("pt-BR", {
    weekday: "long"
  });

  valorEl.innerText = formatarMoeda(mapa[melhorData].valor);
}

function atualizarPiorDia() {
  let nomeEl = document.getElementById("piorDiaNome");
  let valorEl = document.getElementById("piorDiaValor");

  if (!nomeEl || !valorEl || !usuarioAtual) return;

  let mapa = {};

  corridasFirebase
    .filter(item =>
      (
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email
      ) &&
      estaNaSemanaAtual(item.data)
    )
    .forEach(item => {
      if (!mapa[item.data]) {
        mapa[item.data] = { valor: 0 };
      }

      mapa[item.data].valor += numeroSeguro(item.valor);
    });

  let piorData = null;

  Object.keys(mapa).forEach(data => {
    if (!piorData || mapa[data].valor < mapa[piorData].valor) {
      piorData = data;
    }
  });

  if (!piorData) {
    nomeEl.innerText = "-";
    valorEl.innerText = formatarMoeda(0);
    return;
  }

  let dataObj = new Date(piorData + "T00:00:00");

  nomeEl.innerText = dataObj.toLocaleDateString("pt-BR", {
    weekday: "long"
  });

  valorEl.innerText = formatarMoeda(mapa[piorData].valor);
}

// LIMPEZA1 (29/12/2026): atualizarFechamentoMensal removida, sem nenhuma chamada.
async function atualizarAdmin() {
  // CADASTRO-DIRETO (02/01/2027): ninguém aguarda aprovação.
  // Conta antiga ainda "pendente" vira "ativo" sozinha ao
  // abrir este painel (admin pode gravar), sem botão para o
  // Andre apertar. Ativos recolhidos, ações perigosas em
  // "Gerenciar" (bloquear continua lá), contador some.
  let lista = document.getElementById("listaAdminUsuarios");
  let resumo = document.getElementById("resumoAdminPendentes");
  let contador = document.getElementById("contadorAdminPendentes");

  function mostrarContadorAdmin() {
    if (contador) {
      contador.textContent = "";
      contador.style.display = "none";
    }
    if (resumo) {
      resumo.textContent =
        "✅ Cadastro direto: ninguém precisa de aprovação. " +
        "Bloquear continua em Gerenciar.";
    }
  }

  if (!lista) return;

  if (!usuarioEhAdmin()) {
    lista.innerHTML = "<li>Acesso restrito.</li>";
    mostrarContadorAdmin();
    return;
  }

  lista.innerHTML = "<li>Carregando usuários...</li>";

  try {
    let usuariosSnap = await getDocs(collection(db, "usuarios"));
    let usuarios = [];

    usuariosSnap.forEach(docSnap => {
      usuarios.push({ id: docSnap.id, ...docSnap.data() });
    });

    // CADASTRO-DIRETO: limpa pendência antiga sem trabalho
    // manual. Falha numa conta não trava a lista inteira;
    // ela continua entrando no app como pendente liberado.
    for (let usuario of usuarios) {
      if (usuario.status === "pendente") {
        try {
          await updateDoc(
            doc(db, "usuarios", usuario.id),
            { status: "ativo" }
          );
          usuario.status = "ativo";
        } catch (erro) {
          console.warn(
            "CADASTRO-DIRETO: não ativou conta antiga:",
            usuario.id, erro
          );
        }
      }
    }

    let ativos = usuarios.filter(
      u => u.status === "ativo" || u.status === "pendente"
    );
    let outros = usuarios.filter(
      u => u.status !== "pendente" && u.status !== "ativo"
    );

    mostrarContadorAdmin();

    if (!usuarios.length) {
      lista.innerHTML = "<li>Nenhum usuário cadastrado.</li>";
      return;
    }

    function dadosUsuarioAdmin(usuario) {
      return `
          <div class="posicao">👤 ${escaparHtmlGRAFICO2(usuario.nomeExibicao || usuario.email || "sem email")}</div>
          <div>📧 ${escaparHtmlGRAFICO2(usuario.email || "sem email")}</div>
          <div>Status: <strong>${escaparHtmlGRAFICO2(usuario.status || "-")}</strong></div>
          <div>Papel: <strong>${escaparHtmlGRAFICO2(usuario.papel || "-")}</strong></div>`;
    }

    function acoesGerenciarAdmin(usuario) {
      let id = escaparHtmlGRAFICO2(usuario.id);
      let botoes = "";

      if (usuario.status !== "bloqueado") {
        botoes += `
          <button class="secundario" onclick="bloquearUsuario('${id}')">🚫 Bloquear</button>`;
      }
      if (usuario.papel !== "admin") {
        botoes += `
          <button class="secundario" onclick="tornarAdmin('${id}')">👑 Tornar admin</button>`;
      } else {
        botoes += `
          <button class="secundario" onclick="removerAdmin('${id}')">⬇️ Remover admin</button>`;
      }
      botoes += `
          <button class="secundario admin-acao-perigosa" onclick="excluirConta('${id}', '${escaparHtmlGRAFICO2(usuario.email || "")}')">🗑️ Excluir conta</button>`;

      return `
        <details class="admin-gerenciar">
          <summary>⚙️ Gerenciar</summary>
          ${botoes}
        </details>`;
    }

    let html = "";

    if (ativos.length) {
      html += `
        <li class="admin-grupo-recolhido">
          <details>
            <summary>✅ Motoristas ativos (${ativos.length})</summary>
            <ul class="lista-admin-usuarios admin-sublista">`;
      ativos.forEach(usuario => {
        html += `
              <li>
                ${dadosUsuarioAdmin(usuario)}
                ${acoesGerenciarAdmin(usuario)}
              </li>`;
      });
      html += `
            </ul>
          </details>
        </li>`;
    }

    if (outros.length) {
      html += `
        <li class="admin-grupo-recolhido">
          <details>
            <summary>🚫 Bloqueados e outros (${outros.length})</summary>
            <ul class="lista-admin-usuarios admin-sublista">`;
      outros.forEach(usuario => {
        let id = escaparHtmlGRAFICO2(usuario.id);
        html += `
              <li>
                ${dadosUsuarioAdmin(usuario)}
                <button onclick="aprovarUsuario('${id}')">✅ Reativar</button>
                ${acoesGerenciarAdmin(usuario)}
              </li>`;
      });
      html += `
            </ul>
          </details>
        </li>`;
    }

    lista.innerHTML = html;
  } catch (erro) {
    console.error("ADMIN-FIX: falha ao listar usuários", erro);
    if (resumo) {
      resumo.textContent = "⚠️ Não consegui carregar os usuários.";
    }
    lista.innerHTML =
      "<li>⚠️ Não consegui carregar os usuários. " +
      "Confira a conexão e toque em Atualizar lista.</li>";
  }
}
async function removerAdmin(id) {
  if (!confirm("Deseja remover o acesso admin deste usuário?")) {
    return;
  }

  await updateDoc(doc(db, "usuarios", id), {
    status: "ativo",
    papel: "motorista"
  });

  alert("Admin removido!");

  atualizarAdmin();
}

async function aprovarUsuario(id) {
  await updateDoc(doc(db, "usuarios", id), { status: "ativo" });

  alert("Usuário reativado!");

  atualizarAdmin();
  atualizarRankingMetas();
}

async function bloquearUsuario(id) {
  await updateDoc(doc(db, "usuarios", id), { status: "bloqueado" });

  alert("Usuário bloqueado!");

  atualizarAdmin();
  atualizarRankingMetas();
}

async function tornarAdmin(id) {
  await updateDoc(doc(db, "usuarios", id), {
    status: "ativo",
    papel: "admin"
  });

  alert("Usuário virou admin!");

  atualizarAdmin();
  atualizarRankingMetas();
}

function estaNaSemanaAtual(data) {
  let hoje = new Date();
  let inicioSemana = new Date(hoje);
  let diaSemana = hoje.getDay();

  let diferenca = diaSemana === 0 ? -6 : 1 - diaSemana;

  inicioSemana.setDate(hoje.getDate() + diferenca);
  inicioSemana.setHours(0, 0, 0, 0);

  let fimSemana = new Date(inicioSemana);
  fimSemana.setDate(inicioSemana.getDate() + 6);
  fimSemana.setHours(23, 59, 59, 999);

  let dataCorrida = new Date(data + "T00:00:00");

  return dataCorrida >= inicioSemana && dataCorrida <= fimSemana;
}

function formatarData(data) {
  if (!data) return "sem data";

  let partes = data.split("-");

  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

// 23/12/2026: cronômetro Jornada MMS removido a pedido do Andre; o ganho por hora usa o horário de começo/fim informado no lançamento do dia. Dados históricos de jornadas no Firebase foram preservados, só não são mais exibidos.

// VISUAL3: deslize lateral tipo estrada. Guarda a seção
// anterior do menu para saber para que lado deslizar;
// login e telas internas não geram deslize estranho.
let secaoAnteriorVISUAL3 = null;

function abrirTela(id) {

  if (id === "adminTela" && !usuarioEhAdmin()) {
    alert("Acesso restrito ao admin.");
    abrirTela("home");
    return;
  }
  // ADICIONAR-GRUPO: tela só para dono do grupo ou admin.
  if (id === "adicionarGrupoTela" &&
      !podeAdicionarMotoristaGrupoGRUPOS()) {
    alert("Só o dono do grupo ou o admin pode adicionar motorista.");
    abrirTela("grupoTela");
    return;
  }
  // ENXUGAR: guarda a tela aberta para redesenhar só ela.
  telaAtualENXUGAR = id;

  document.querySelectorAll(".tela").forEach(tela => {
    tela.classList.remove("ativa", "deslize-direita", "deslize-esquerda");
  });

  let tela = document.getElementById(id);

  // VISUAL3: ordem do menu (Home, Corrida, Metas, Gráfico,
  // Mais). Ir para a direita: a tela entra deslizando da
  // direita; voltar: entra da esquerda, como trocar de
  // faixa. Mesma seção ou login: sem deslize.
  const ordemMenuVISUAL3 = {
    home: 0, novaCorridaTela: 1, metasTela: 2,
    graficoTela: 3, maisTela: 4,
    contaTela: 4, grupoTela: 4, gastosTela: 4,
    desafiosTela: 4, conquistasTela: 4, minhasTela: 4,
    rankingTela: 4, historicoTela: 4, adminTela: 4,
    adicionarGrupoTela: 4
  };
  const secaoNovaVISUAL3 = ordemMenuVISUAL3[id];

  if (tela) {
    tela.classList.add("ativa");
    if (
      secaoAnteriorVISUAL3 !== null &&
      secaoNovaVISUAL3 !== undefined &&
      secaoNovaVISUAL3 !== secaoAnteriorVISUAL3
    ) {
      tela.classList.add(
        secaoNovaVISUAL3 > secaoAnteriorVISUAL3
          ? "deslize-direita"
          : "deslize-esquerda"
      );
    }
  }
  secaoAnteriorVISUAL3 =
    secaoNovaVISUAL3 === undefined ? null : secaoNovaVISUAL3;

  // VISUAL item 14: menu inferior mostra onde você está.
  // Telas internas acendem a seção delas (quase tudo vive
  // dentro de "Mais"); login não acende nenhum botão.
  const secaoMenuVISUAL = {
    home: "home",
    novaCorridaTela: "novaCorridaTela",
    metasTela: "metasTela",
    graficoTela: "graficoTela",
    maisTela: "maisTela",
    contaTela: "maisTela",
    grupoTela: "maisTela",
    gastosTela: "maisTela",
    desafiosTela: "maisTela",
    conquistasTela: "maisTela",
    minhasTela: "maisTela",
    rankingTela: "maisTela",
    historicoTela: "maisTela",
    adminTela: "maisTela",
    adicionarGrupoTela: "maisTela"
  }[id];
  document.querySelectorAll("#menuApp button[data-tela]").forEach(botao => {
    const ativo = botao.dataset.tela === secaoMenuVISUAL;
    botao.classList.toggle("visual-menu-ativo", ativo);
    if (ativo) botao.setAttribute("aria-current", "page");
    else botao.removeAttribute("aria-current");
  });

  /* =========================
     HOME
     ========================= */

  if (id === "home") {
    // ENXUGAR: pendentes da Home desenham ao abrir.
    executarPendentesENXUGAR("home");
    // G5/G9: avisos de vencimento e de gasto alto na home.
    carregarDadosHomeG5G9();
  }
  if (id === "conquistasTela") {
    executarPendentesENXUGAR("conquistasTela");
  }

  /* =========================
     METAS
     ========================= */

  if (id === "metasTela") {
    limparPendentesCobertosENXUGAR(["metas", "rankingMetas"]);
    carregarGastosFirebase();
    atualizarMetas();
    atualizarMetaReal();
    atualizarRankingMetas();
    atualizarMelhorDia();
    atualizarPiorDia();
    atualizarMetaInteligente();
  }

  if (id === "adminTela") {
    atualizarAdmin();
  }

  if (id === "graficoTela") {
    limparPendentesCobertosENXUGAR(["grafico", "historicoCards"]);
    atualizarHistoricoMensalCards();

    offsetSemanaGrafico = 0;

    carregarSemanaGrafico();
    // ENXUGAR: Chart.js só agora; enquanto baixa, as barras
    // mostram os números. Ao chegar, redesenha linha e pizza.
    // ENXUGAR-FIX: redesenho direto dos dois gráficos (além
    // da semana) e resize depois do deslize, para a reserva
    // em barras sempre dar lugar à linha e à pizza.
    carregarChartJSENXUGAR().then(carregouChart => {
      if (carregouChart && telaAtualENXUGAR === "graficoTela") {
        carregarSemanaGrafico();
        requestAnimationFrame(() => {
          try { atualizarGrafico(); } catch (e) { console.warn("ENXUGAR-FIX pizza:", e); }
          try { atualizarGraficoLinha(); } catch (e) { console.warn("ENXUGAR-FIX linha:", e); }
          setTimeout(() => {
            try {
              if (grafico && grafico.resize) grafico.resize();
              if (graficoLinha && graficoLinha.resize) graficoLinha.resize();
            } catch (e) { console.warn("ENXUGAR-FIX resize:", e); }
          }, 320);
        });
      }
    });

    // GRAFICO-FIX: depois do deslize lateral, garante o
    // tamanho final dos gráficos já criados.
    setTimeout(() => {
      try {
        if (grafico && grafico.resize) grafico.resize();
        if (graficoLinha && graficoLinha.resize) graficoLinha.resize();
      } catch (erroResizeGrafico) {
        console.warn("GRAFICO-FIX: resize falhou:", erroResizeGrafico);
      }
    }, 300);
  }

  if (id === "historicoTela") {
  limparPendentesCobertosENXUGAR(["historicoCards"]);
  executarPendentesENXUGAR("historicoTela");
  carregarGastosFirebase();
  atualizarHistoricoMensalCards();
}

if (id === "minhasTela") {
  limparPendentesCobertosENXUGAR(["minhas"]);
  atualizarMinhasCorridas();
}

if (id === "rankingTela") {
  limparPendentesCobertosENXUGAR(["rankingMetas"]);
  executarPendentesENXUGAR("rankingTela");
  atualizarRankingMetas();
}

if (id === "grupoTela") {
  limparPendentesCobertosENXUGAR(["grupo"]);
  carregarGrupo();
}

// ADICIONAR-GRUPO: lista desenha ao abrir a tela.
if (id === "adicionarGrupoTela") {
  desenharAdicionarGrupoGRUPOS();
}

if (id === "gastosTela") {
  limparPendentesCobertosENXUGAR(
    ["gastos", "custos", "reservas", "pagamentos"]
  );
  carregarGastosFirebase();
  carregarCustosFixos();
  // GH: pagamentos de custos fixos para o histórico (consulta).
  carregarPagamentosCustosFixosGH();
  // G5: reservas de manutenção ficam junto dos custos fixos.
  carregarReservasCarro();
}

if (id === "desafiosTela") {
  limparPendentesCobertosENXUGAR(["metricas"]);
  atualizarMetricas();
}

}

window.abrirTela = abrirTela;



// ENXUGAR: pedidos repetidos no mesmo instante viram uma
// passada só (microtask, antes de pintar a tela).
function atualizarTudo() {
  if (atualizarTudoAgendadoENXUGAR) return;
  atualizarTudoAgendadoENXUGAR = true;
  queueMicrotask(() => {
    atualizarTudoAgendadoENXUGAR = false;
    executarAtualizarTudoENXUGAR();
  });
}
function executarAtualizarTudoENXUGAR() {
  aplicarPrivacidadeMenus();
  let totalHojeCorrida =
  document.getElementById("totalHojeCorrida");

let corridasHojeCorrida =
  document.getElementById("corridasHojeCorrida");

let agora = new Date();

let hoje =
  `${agora.getFullYear()}-` +
  `${String(agora.getMonth() + 1).padStart(2, "0")}-` +
  `${String(agora.getDate()).padStart(2, "0")}`;

let corridasHoje = corridasFirebase.filter(item =>
  item.data === hoje &&
  (
    item.uid === usuarioAtual?.uid ||
    item.email === usuarioAtual?.email
  )
);

let totalHoje = corridasHoje.reduce(
  (soma, item) =>
    soma + Number(item.valor || 0),
  0
);

let qtdHoje = corridasHoje.reduce(
  (soma, item) =>
    soma + Number(item.corridas || 0),
  0
);

if (totalHojeCorrida) {
  totalHojeCorrida.innerText =
    formatarMoeda(totalHoje);
}

if (corridasHojeCorrida) {
  corridasHojeCorrida.innerText =
    qtdHoje;
}
let nomeMotoristaAtual =
  document.getElementById("nomeMotoristaAtual");
  let nomeExibicaoInput =
  document.getElementById("nomeExibicao");

let emailConta =
  document.getElementById("emailConta");

if (nomeExibicaoInput) {
  nomeExibicaoInput.value =
    dadosUsuario?.nomeExibicao || "";
}

if (emailConta) {
  emailConta.innerText =
    usuarioAtual?.email || "Sem email";
}

let nomeVisual =
  dadosUsuario?.nomeExibicao ||
  usuarioAtual.displayName ||
  usuarioAtual.email?.split("@")[0] ||
  "Motorista";

if (nomeMotoristaAtual) {
  nomeMotoristaAtual.innerText = nomeVisual;
}
let usuarioLogado =
  document.getElementById("usuarioLogado");

if (usuarioLogado) {
  usuarioLogado.innerText =
    `👋 Bem-vindo, ${nomeVisual}`;
}


  // ENXUGAR: só a tela aberta redesenha; o resto fica pendente
  // e desenha ao abrir. Grupo nunca é buscado aqui: ranking e
  // desafio da turma usam o que já está em memória (GRUPOS).
  pedirAtualizacaoENXUGAR([
    "avisos", "lider", "assistente", "metricas", "inteligencia",
    "ranking", "campeonato", "rankingMetas", "hall", "recordes",
    "grafico", "historicoCards", "historicoMensal", "comparativo",
    "minhas", "metas", "grupo"
  ]);
  
}
window.setValorRapido = function(valor) {

  let valorInput =
    document.getElementById("valor");

  if (valorInput) {

    let valorAtual =
      Number(valorInput.value || 0);

    valorInput.value =
      valorAtual + valor;

  }

};

window.setCorridasRapidas = function(qtd) {

  let corridasInput =
    document.getElementById("corridas");

  if (corridasInput) {

    let corridasAtual =
      Number(corridasInput.value || 0);

    corridasInput.value =
      corridasAtual + qtd;

  }

};
function atualizarRanking() {
  let lista = document.getElementById("ranking");

  if (!lista) return;

  lista.innerHTML = "";

  let totalGeral = ranking.reduce(
    (soma, item) => soma + item.valor,
    0
  );

  ranking.forEach((m, index) => {

    let medalha = `${index + 1}º`;

    if (index === 0) medalha = "🥇";
    if (index === 1) medalha = "🥈";
    if (index === 2) medalha = "🥉";

    let porcentagem = totalGeral > 0
      ? Math.round((m.valor / totalGeral) * 100)
      : 0;

    lista.innerHTML += `
      <li class="ranking-card">

        <div class="ranking-topo">
          <span class="ranking-medalha">
            ${medalha}
          </span>

          <span class="ranking-nome">
            ${escaparHtmlGRAFICO2(m.nome)}
          </span>
        </div>

        ${
          usuarioEhAdmin()
            ? `
              <div class="ranking-valor">
                💰 ${formatarMoeda(m.valor)}
              </div>
            `
            : `
              <div class="ranking-valor">
                📊 ${porcentagem}% do total
              </div>
            `
        }

        <div class="ranking-corridas">
          🚗 ${m.corridas} corridas
        </div>

      </li>
    `;
  });
}
function atualizarCampeonatoSemana() {

  let div = document.getElementById("campeaoSemana");

  if (!div) return;

  // COMPARACAO-FIX: campeonato mostra a comparação geral
  // (todos os motoristas com rankingPublico na semana) e,
  // quando ainda não há outros, explica o porquê em vez de
  // parecer que os motoristas sumiram.
  const comparacao = comparacaoSemanaCOMPARACAO(
    rankingPublicoDocs,
    chaveSemanaSEG(chaveDataLocal(new Date())),
    (dadosUsuario && dadosUsuario.grupoId) || "",
    usuarioAtual ? usuarioAtual.uid : ""
  );
  const aviso = comparacao.aviso
    ? `<p class="comparacao-aviso">${escaparHtmlGRAFICO2(comparacao.aviso)}</p>`
    : "";

  if (!ranking || ranking.length === 0) {

    div.innerHTML = `
      <p class="comparacao-alcance">Comparação geral • todos os motoristas do MMS</p>
      <p>Nenhum resultado esta semana ainda. Lance seu dia para entrar no ranking.</p>
      ${aviso}
    `;

    return;
  }

  let html = `
    <p class="comparacao-alcance">Comparação geral • todos os motoristas do MMS</p>
  `;

  let medalhas = ["🥇", "🥈", "🥉"];

  ranking.slice(0, 3).forEach((item, index) => {

    html += `
      <div class="campeonato-item">

        <div class="campeonato-posicao">
          ${medalhas[index] || `${index + 1}º`}
        </div>

        <div class="campeonato-info">

          <strong>${escaparHtmlGRAFICO2(item.nome)}</strong><br>

          💰 ${formatarMoeda(item.valor)}<br>

          🚗 ${item.corridas} corridas

        </div>

      </div>
    `;

  });

  div.innerHTML = html + aviso;

}
let filtroCorridaAtual = "Todas";

window.filtrarCorridas = function (origem, botao) {
  filtroCorridaAtual = origem;

  document
    .querySelectorAll(".filtro-corrida")
    .forEach(btn => btn.classList.remove("ativo"));

  botao.classList.add("ativo");

  atualizarMinhasCorridas();
};

function atualizarMinhasCorridas() {
  const lista = document.getElementById("listaMinhas");
  const totalEl = document.getElementById("meuTotal");

  if (!lista || !totalEl || !usuarioAtual) return;

  lista.innerHTML = "";

  const converterValor = valor => {
    if (typeof valor === "string") {
      valor = valor
        .replace("R$", "")
        .replace(/\./g, "")
        .replace(",", ".")
        .trim();
    }

    return Number(valor) || 0;
  };

  const criarDataLocal = dataTexto => {
    if (!dataTexto) return null;

    const partes = dataTexto.split("-");

    if (partes.length !== 3) {
      return new Date(dataTexto);
    }

    const ano = Number(partes[0]);
    const mes = Number(partes[1]) - 1;
    const dia = Number(partes[2]);

    return new Date(ano, mes, dia);
  };

  const obterTituloData = dataTexto => {
    const dataRegistro = criarDataLocal(dataTexto);

    if (!dataRegistro || isNaN(dataRegistro.getTime())) {
      return "Data não informada";
    }

    dataRegistro.setHours(0, 0, 0, 0);

    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);

    const ontem = new Date(hoje);
    ontem.setDate(ontem.getDate() - 1);

    if (dataRegistro.getTime() === hoje.getTime()) {
      return "Hoje";
    }

    if (dataRegistro.getTime() === ontem.getTime()) {
      return "Ontem";
    }

    return formatarData(dataTexto);
  };

let minhas = corridasFirebase.filter(
  item =>
    item.uid === usuarioAtual.uid ||
    item.email === usuarioAtual.email
);

if (filtroCorridaAtual !== "Todas") {
  minhas = minhas.filter(
    item => item.origem === filtroCorridaAtual
  );
}
  const total = minhas.reduce((soma, item) => {
    return soma + converterValor(item.valor);
  }, 0);

  minhas.sort((a, b) => {
    const dataA = criarDataLocal(a.data);
    const dataB = criarDataLocal(b.data);

    return (dataB?.getTime() || 0) - (dataA?.getTime() || 0);
  });

  const corridasPorData = {};

  minhas.forEach(item => {
    const chaveData = item.data || "sem-data";

    if (!corridasPorData[chaveData]) {
      corridasPorData[chaveData] = [];
    }

    corridasPorData[chaveData].push(item);
  });

  Object.entries(corridasPorData).forEach(([data, registrosDoDia]) => {
    const totalDia = registrosDoDia.reduce((soma, item) => {
      return soma + converterValor(item.valor);
    }, 0);

    const quantidadeCorridasDia = registrosDoDia.reduce((soma, item) => {
      return soma + (Number(item.corridas) || 0);
    }, 0);

    let cardsDoDia = "";

    registrosDoDia.forEach(item => {
      let selo = "Sem origem";
      let classeOrigem = "origem-sem";

      if (item.origem === "Uber") {
        selo = "Uber";
        classeOrigem = "origem-uber";
      } else if (item.origem === "99") {
        selo = "99";
        classeOrigem = "origem-99";
      } else if (item.origem === "Particular") {
        selo = "Particular";
        classeOrigem = "origem-particular";
      }

      cardsDoDia += `
        <li class="card-corrida">

          <div class="topo-corrida">

            <div class="valor-corrida">
              ${formatarMoeda(item.valor)}
            </div>

            <div class="origem-corrida ${classeOrigem}">
              <span class="bolinha-origem"></span>
              ${selo}
            </div>

          </div>

          <div class="info-corrida">
            <span>🚗 ${item.corridas || 0} corridas</span>
          </div>

          <div class="acoes-corrida">

            <button onclick="editarCorrida('${item.id}')">
              ✏️ Editar
            </button>

            <button onclick="excluirCorrida('${item.id}')">
              🗑️ Excluir
            </button>

          </div>

        </li>
      `;
    });

    lista.innerHTML += `
      <li class="grupo-corridas-dia">

        <div class="cabecalho-corridas-dia">

          <div>
            <strong class="titulo-corridas-dia">
              ${obterTituloData(data)}
            </strong>

            <span class="resumo-corridas-dia">
              ${quantidadeCorridasDia} corridas
            </span>
          </div>

          <strong class="total-corridas-dia">
            ${formatarMoeda(totalDia)}
          </strong>

        </div>

        <ul class="lista-corridas-dia">
          ${cardsDoDia}
        </ul>

      </li>
    `;
  });

  if (minhas.length === 0) {
    lista.innerHTML = `
      <li class="minhas-vazio">
        Nenhuma corrida registrada ainda. Toque em Corrida para lançar seu primeiro dia.
      </li>
    `;
  }

  totalEl.innerText = formatarMoeda(total);
}

// LIMPEZA1 (29/12/2026): atualizarHistoricoMensal removida, sem nenhuma chamada.
function atualizarComparativoMensal() {

 let atualEl =
  document.getElementById("comparativoMesAtual");

let projecaoEl =
  document.getElementById("comparativoProjecao");

let anteriorEl =
  document.getElementById("comparativoMesAnterior");

let tendenciaEl =
  document.getElementById("comparativoTendencia");

  if (
    !atualEl ||
    !projecaoEl ||
    !anteriorEl ||
    !tendenciaEl ||
    !usuarioAtual
  ) return;

  let hoje = new Date();

  let mesAtual = hoje.getMonth();
  let anoAtual = hoje.getFullYear();

  let mesAnterior =
    mesAtual === 0 ? 11 : mesAtual - 1;

  let anoAnterior =
    mesAtual === 0
      ? anoAtual - 1
      : anoAtual;

  let totalAtual = 0;
  let totalAnterior = 0;

  let diasTrabalhados = new Set();

  corridasFirebase.forEach(item => {

    if (
      item.uid !== usuarioAtual.uid &&
      item.email !== usuarioAtual.email
    ) return;

    if (!item.data) return;

    let data =
      new Date(item.data + "T00:00:00");

    if (
      data.getMonth() === mesAtual &&
      data.getFullYear() === anoAtual
    ) {
      totalAtual += Number(item.valor || 0);

      diasTrabalhados.add(item.data);
    }

    if (
      data.getMonth() === mesAnterior &&
      data.getFullYear() === anoAnterior
    ) {
      totalAnterior += Number(item.valor || 0);
    }

  });
  

  let mediaDiaria = 0;

  if (diasTrabalhados.size > 0) {
    mediaDiaria =
      totalAtual / diasTrabalhados.size;
  }

  let diasNoMes =
    new Date(
      anoAtual,
      mesAtual + 1,
      0
    ).getDate();

  // A1: projeção realista, pela frequência de dias rodados.
  let projecao =
    projecaoMesRealista(
      totalAtual,
      diasTrabalhados.size,
      hoje.getDate(),
      diasNoMes
    );

  let tendencia = 0;

  if (totalAnterior > 0) {
    tendencia =
      (
        (projecao - totalAnterior)
        / totalAnterior
      ) * 100;
  }

  atualEl.innerText =
    formatarMoeda(totalAtual);

  projecaoEl.innerText =
    formatarMoeda(projecao);

  anteriorEl.innerText =
    formatarMoeda(totalAnterior);

  // MAT6 item 5: nos primeiros 7 dias a tendência % contra
  // o mês anterior inteiro exagera; mostra que ainda é cedo
  // em vez de um percentual que assusta ou ilude.
  if (hoje.getDate() < 8 || totalAnterior <= 0) {
    tendenciaEl.innerHTML = "🌱 ainda cedo no mês";
    tendenciaEl.style.background = "#555";
  } else {
    let emoji = tendencia >= 0 ? "🔥" : "📉";
    let sinal = tendencia >= 0 ? "+" : "";
    tendenciaEl.innerHTML =
      `${emoji} ${sinal}${tendencia.toFixed(1)}%`;
    tendenciaEl.style.background =
      tendencia >= 0 ? "#0c9d58" : "#d32f2f";
  }

}
function atualizarRecordes() {
  if (!usuarioAtual) return;

  let melhorDiaEl = document.getElementById("recordeMelhorDia");
  let melhorSemanaEl = document.getElementById("recordeMelhorSemana");
  let melhorMesEl = document.getElementById("recordeMelhorMes");
  let corridasEl = document.getElementById("recordeCorridas");

  if (!melhorDiaEl || !melhorSemanaEl || !melhorMesEl || !corridasEl) return;

  let dias = {};
  let semanas = {};
  let meses = {};

  corridasFirebase.forEach(item => {
    if (
      item.uid !== usuarioAtual.uid &&
      item.email !== usuarioAtual.email
    ) return;

    if (!item.data) return;

    let valor = Number(item.valor || 0);
    let qtdCorridas = Number(item.corridas || 0);
    let dataObj = new Date(item.data + "T00:00:00");

    let chaveDia = item.data;
    let inicioSemana = obterInicioSemana(dataObj);
    let chaveSemana = chaveDataLocal(inicioSemana);
    let chaveMes = `${dataObj.getFullYear()}-${String(dataObj.getMonth() + 1).padStart(2, "0")}`;

    if (!dias[chaveDia]) dias[chaveDia] = { total: 0, corridas: 0 };
    if (!semanas[chaveSemana]) semanas[chaveSemana] = 0;
    if (!meses[chaveMes]) meses[chaveMes] = 0;

    dias[chaveDia].total += valor;
    dias[chaveDia].corridas += qtdCorridas;
    semanas[chaveSemana] += valor;
    meses[chaveMes] += valor;
  });

  let melhorDia = 0;
  let melhorSemana = 0;
  let melhorMes = 0;
  let maiorCorridas = 0;

  Object.values(dias).forEach(dia => {
    melhorDia = Math.max(melhorDia, dia.total);
    maiorCorridas = Math.max(maiorCorridas, dia.corridas);
  });

  Object.values(semanas).forEach(total => {
    melhorSemana = Math.max(melhorSemana, total);
  });

  Object.values(meses).forEach(total => {
    melhorMes = Math.max(melhorMes, total);
  });

  melhorDiaEl.innerText = formatarMoeda(melhorDia);
  melhorSemanaEl.innerText = formatarMoeda(melhorSemana);
  melhorMesEl.innerText = formatarMoeda(melhorMes);
  corridasEl.innerText = `${maiorCorridas} corridas`;
}
const bibliotecaInsights = {

  inicio: {
    semCorridas: {
      titulo: "⚪ Comece sua semana",
      linha1: "Registre suas corridas para o MMS calcular sua projeção.",
      linha2: "O assistente vai acompanhar meta, gastos e lucro.",
      classe: "assistente-neutro"
    },

    semMeta: {
      titulo: "⚪ Defina uma meta",
      linha1: "",
      linha2: "Cadastre uma meta semanal para liberar o Farol MMS.",
      classe: "assistente-neutro"
    }
  },

  meta: {
    verde: {
      titulo: "📈 Projeção semanal",
      linha1: "🟢 Farol Verde",
      linha2: "",
      classe: "assistente-verde"
    },

    amarelo: {
      titulo: "📈 Projeção semanal",
      linha1: "🟡 Farol Amarelo",
      linha2: "",
      classe: "assistente-amarelo"
    },

    vermelho: {
      titulo: "📈 Projeção semanal",
      linha1: "🔴 Farol Vermelho",
      linha2: "",
      classe: "assistente-vermelho"
    }
  },

  ranking: {
    lideranca: {
      texto: "🏆 Você está liderando a semana."
    },

    perseguindo: {
      texto: "🏁 Você está perto de subir no ranking."
    }
  },

  xp: {
    quaseNivel: {
      texto: "⭐ Falta pouco para subir de nível."
    }
  },

  gastos: {
    alerta: {
      texto: "💰 Atenção aos gastos desta semana."
    }
  }

};
function obterInsightInicio(minhasSemana, meta) {

  if (minhasSemana.length === 0) {
    return bibliotecaInsights.inicio.semCorridas;
  }

  if (meta <= 0) {
    return bibliotecaInsights.inicio.semMeta;
  }

  return null;

}
function obterInsightMeta(
  meta,
  totalSemana,
  projecaoFinal,
  metaReal,
  necessarioPorDia,
  diasRestantes,
  mostraFaltaIntel
) {

  // INTEL item 1: dias restantes podem ser os dias normais de
  // trabalho (número quebrado = média do padrão), não só
  // dias de calendário.
  const textoDias =
    diasRestantes === 1
      ? "no seu próximo dia de trabalho"
      : Number.isInteger(diasRestantes)
        ? `nos próximos ${diasRestantes} dias`
        : "nos seus dias normais de trabalho até domingo";

  // Nenhuma meta configurada
  if (meta <= 0) {
    return {
      prioridade: 100,
      titulo: "🎯 Defina sua meta semanal",
      linha1: "O Assistente ainda não tem uma meta para acompanhar.",
      linha2: "Escolha uma meta e eu acompanho seu progresso durante a semana.",
      classe: "assistente-neutro"
    };
  }

  const diferencaProjecao =
    projecaoFinal - metaReal;

  const faltaAtual =
    Math.max(0, metaReal - totalSemana);

  // A meta já foi atingida
  if (totalSemana >= metaReal) {
    return {
      prioridade: 95,
      titulo: `🏆 Meta semanal atingida!\n${formatarMoeda(totalSemana)}`,
      linha1: "Excelente trabalho!",
      linha2:
        `Você já superou sua meta de faturamento em ` +
        `${formatarMoeda(totalSemana - metaReal)}.`,
      classe: "assistente-verde"
    };
  }

 // A previsão inteligente indica que vai superar a meta
if (diferencaProjecao >= 0) {
  return {
    prioridade: 70,

    titulo:
      `🧠 Previsão Inteligente\n${formatarMoeda(projecaoFinal)}`,

    linha1:
      `Comparando sua semana atual com as 3 mais semelhantes do seu histórico.`,

    linha2:
      `Sua previsão indica que você deve superar sua meta em ${formatarMoeda(diferencaProjecao)}.`,

    classe:
      "assistente-verde"
  };
}

  // VISUAL-FIX: quando a linha de inteligência abaixo já
  // explica quanto falta por dia trabalhado, o topo não
  // repete os mesmos valores; só dá o contexto. Sem a
  // linha de baixo (ex.: sem dias de trabalho até domingo),
  // o topo continua mostrando a falta, como antes.
  // Está perto da meta: falta até 10%
  if (faltaAtual <= metaReal * 0.10) {
    return {
      prioridade: 85,
      titulo: `🎯 Você está muito perto!\n${formatarMoeda(projecaoFinal)}`,
      linha1: mostraFaltaIntel
        ? "Sua projeção está pertinho da meta de faturamento da semana."
        : `Faltam ${formatarMoeda(faltaAtual)} para atingir sua meta.`,
      linha2: mostraFaltaIntel
        ? "Veja abaixo quanto falta por dia trabalhado."
        : `Fazendo cerca de ${formatarMoeda(necessarioPorDia)} por dia ` +
          `${textoDias}, você consegue.`,
      classe: "assistente-amarelo"
    };
  }

  // Ritmo abaixo da meta
  return {
    prioridade: 90,
    titulo: `📉 Vamos recuperar o ritmo\n${formatarMoeda(projecaoFinal)}`,
    linha1: mostraFaltaIntel
      ? "Sua projeção está abaixo da meta de faturamento da semana."
      : `Ainda faltam ${formatarMoeda(faltaAtual)} para sua meta.`,
    linha2: mostraFaltaIntel
      ? "Veja abaixo quanto falta por dia trabalhado."
      : `Será preciso fazer cerca de ${formatarMoeda(necessarioPorDia)} por dia ` +
        `${textoDias}.`,
    classe: "assistente-vermelho"
  };
}
function obterInsightRanking(dados) {

  if (!dados || dados.posicao <= 0) {
    return null;
  }

  if (dados.posicao === 1) {
    return {
      prioridade: 75,
      tipo: "ranking",
      titulo: "🏆 Você lidera a semana!",
      linha1:
        dados.vantagem > 0
          ? `Sua vantagem é de ${formatarMoeda(dados.vantagem)}.`
          : "Você está no topo do ranking.",
      linha2:
        "Continue registrando suas corridas para defender a liderança.",
      classe: "assistente-verde"
    };
  }

  if (dados.posicao === 2) {
    return {
      prioridade: 80,
      tipo: "ranking",
      titulo: "🥈 Você está perto da liderança",
      linha1:
        `Faltam ${formatarMoeda(dados.faltaPrimeiro)} para alcançar o 1º lugar.`,
      linha2:
        "Uma boa sequência pode colocar você no topo.",
      classe: "assistente-amarelo"
    };
  }

  if (dados.faltaAcima > 0) {
    return {
      prioridade: 60,
      tipo: "ranking",
      titulo: `🏁 Você está em ${dados.posicao}º lugar`,
      linha1:
        `Faltam ${formatarMoeda(dados.faltaAcima)} para subir uma posição.`,
      linha2:
        "Continue avançando no ranking semanal.",
      classe: "assistente-neutro"
    };
  }

  return null;
}
function analisarHistoricoSemanal(corridas, usuarioAtual) {

  if (!usuarioAtual) {
    return null;
  }

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  const inicioSemanaAtual =
    obterInicioSemana(hoje);

  inicioSemanaAtual.setHours(0, 0, 0, 0);

  let diaAtualSemana = hoje.getDay();

  // Domingo passa a valer 7
  if (diaAtualSemana === 0) {
    diaAtualSemana = 7;
  }

  const converterValor = valor => {

    if (typeof valor === "string") {
      valor = valor
        .replace("R$", "")
        .replace(/\./g, "")
        .replace(",", ".")
        .trim();
    }

    return Number(valor) || 0;
  };

  const criarDataLocal = dataTexto => {

    if (!dataTexto) {
      return null;
    }

    const partes = dataTexto.split("-");

    if (partes.length !== 3) {
      return new Date(dataTexto);
    }

    return new Date(
      Number(partes[0]),
      Number(partes[1]) - 1,
      Number(partes[2])
    );
  };

  const minhasCorridas =
    corridas.filter(item =>
      item.uid === usuarioAtual.uid ||
      item.email === usuarioAtual.email
    );

  const totaisSemanasAnteriores = [];
  const valoresMesmoDia = [];

  for (let numeroSemana = 1; numeroSemana <= 8; numeroSemana++) {

    const inicioSemana =
      new Date(inicioSemanaAtual);

    inicioSemana.setDate(
      inicioSemana.getDate() - numeroSemana * 7
    );

    const limiteMesmoPonto =
      new Date(inicioSemana);

    limiteMesmoPonto.setDate(
      limiteMesmoPonto.getDate() + diaAtualSemana - 1
    );

    limiteMesmoPonto.setHours(23, 59, 59, 999);

    const dataMesmoDia =
      new Date(inicioSemana);

    dataMesmoDia.setDate(
      dataMesmoDia.getDate() + diaAtualSemana - 1
    );

    dataMesmoDia.setHours(0, 0, 0, 0);

    let totalAteMesmoDia = 0;
    let totalMesmoDia = 0;
    let semanaPossuiDados = false;

    minhasCorridas.forEach(item => {

      const dataCorrida =
        criarDataLocal(item.data);

      if (
        !dataCorrida ||
        isNaN(dataCorrida.getTime())
      ) {
        return;
      }

      dataCorrida.setHours(0, 0, 0, 0);

      if (
        dataCorrida >= inicioSemana &&
        dataCorrida <= limiteMesmoPonto
      ) {
        totalAteMesmoDia +=
          converterValor(item.valor);

        semanaPossuiDados = true;
      }

      if (
        dataCorrida.getTime() ===
        dataMesmoDia.getTime()
      ) {
        totalMesmoDia +=
          converterValor(item.valor);
      }

    });

    if (semanaPossuiDados) {
      totaisSemanasAnteriores.push(
        totalAteMesmoDia
      );
    }

    if (totalMesmoDia > 0) {
      valoresMesmoDia.push(
        totalMesmoDia
      );
    }

  }

  const mediaSemanasMesmoPonto =
    totaisSemanasAnteriores.length > 0
      ? totaisSemanasAnteriores.reduce(
          (soma, valor) => soma + valor,
          0
        ) / totaisSemanasAnteriores.length
      : 0;

  const mediaMesmoDia =
    valoresMesmoDia.length > 0
      ? valoresMesmoDia.reduce(
          (soma, valor) => soma + valor,
          0
        ) / valoresMesmoDia.length
      : 0;

  const totalSemanaAtual =
    minhasCorridas
      .filter(item =>
        estaNaSemanaAtual(item.data)
      )
      .reduce(
        (soma, item) =>
          soma + converterValor(item.valor),
        0
      );

  const diferencaPercentual =
    mediaSemanasMesmoPonto > 0
      ? (
          (
            totalSemanaAtual -
            mediaSemanasMesmoPonto
          ) /
          mediaSemanasMesmoPonto
        ) * 100
      : 0;

  return {
    totalSemanaAtual,
    mediaSemanasMesmoPonto,
    mediaMesmoDia,
    diferencaPercentual,
    semanasComparadas:
      totaisSemanasAnteriores.length,
    diasComparados:
      valoresMesmoDia.length
  };
}
function calcularProjecaoHistorica(corridas, usuarioAtual) {

  if (!usuarioAtual) {
    return null;
  }

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  const inicioSemanaAtual =
    obterInicioSemana(hoje);

  inicioSemanaAtual.setHours(0, 0, 0, 0);

  let diaAtualSemana = hoje.getDay();

  // Domingo representa o 7º dia da semana.
  if (diaAtualSemana === 0) {
    diaAtualSemana = 7;
  }

  const converterValor = valor => {

    if (typeof valor === "string") {
      valor = valor
        .replace("R$", "")
        .replace(/\./g, "")
        .replace(",", ".")
        .trim();
    }

    return Number(valor) || 0;
  };

  const criarDataLocal = dataTexto => {

    if (!dataTexto) {
      return null;
    }

    const partes = dataTexto.split("-");

    if (partes.length !== 3) {
      return new Date(dataTexto);
    }

    return new Date(
      Number(partes[0]),
      Number(partes[1]) - 1,
      Number(partes[2])
    );
  };

  const minhasCorridas =
    corridas.filter(item =>
      item.uid === usuarioAtual.uid ||
      item.email === usuarioAtual.email
    );

  const semanasHistoricas = [];

  // Analisa até 8 semanas anteriores.
  for (
    let numeroSemana = 1;
    numeroSemana <= 8;
    numeroSemana++
  ) {

    const inicioSemana =
      new Date(inicioSemanaAtual);

    inicioSemana.setDate(
      inicioSemana.getDate() -
      numeroSemana * 7
    );

    const fimSemana =
      new Date(inicioSemana);

    fimSemana.setDate(
      fimSemana.getDate() + 6
    );

    fimSemana.setHours(23, 59, 59, 999);

    const limiteMesmoPonto =
      new Date(inicioSemana);

    limiteMesmoPonto.setDate(
      limiteMesmoPonto.getDate() +
      diaAtualSemana - 1
    );

    limiteMesmoPonto.setHours(
      23,
      59,
      59,
      999
    );

    let totalAteMesmoPonto = 0;
    let totalFinalSemana = 0;
    let possuiDados = false;

    minhasCorridas.forEach(item => {

      const dataCorrida =
        criarDataLocal(item.data);

      if (
        !dataCorrida ||
        isNaN(dataCorrida.getTime())
      ) {
        return;
      }

      dataCorrida.setHours(0, 0, 0, 0);

      const valor =
        converterValor(item.valor);

      if (
        dataCorrida >= inicioSemana &&
        dataCorrida <= fimSemana
      ) {
        totalFinalSemana += valor;
        possuiDados = true;
      }

      if (
        dataCorrida >= inicioSemana &&
        dataCorrida <= limiteMesmoPonto
      ) {
        totalAteMesmoPonto += valor;
      }

    });

    if (
      possuiDados &&
      totalAteMesmoPonto > 0 &&
      totalFinalSemana > 0
    ) {
      semanasHistoricas.push({
        numeroSemana,
        totalAteMesmoPonto,
        totalFinalSemana
      });
    }

  }

  const totalSemanaAtual =
    minhasCorridas
      .filter(item =>
        estaNaSemanaAtual(item.data)
      )
      .reduce(
        (soma, item) =>
          soma + converterValor(item.valor),
        0
      );

  if (semanasHistoricas.length < 2) {
    return {
      totalSemanaAtual,
      projecaoConservadora: 0,
      projecaoProvavel: 0,
      projecaoOtimista: 0,
      fatorProvavel: 0,
      semanasUsadas:
        semanasHistoricas.length,
      confianca: "baixa",
      motivo: "Histórico insuficiente",
      semanasSemelhantes: []
    };
  }

  /*
    Compara o total atual com o valor que cada
    semana anterior possuía neste mesmo ponto.
  */
  const semanasSemelhantes =
    semanasHistoricas
      .map(semana => {

        const diferencaAbsoluta =
          Math.abs(
            totalSemanaAtual -
            semana.totalAteMesmoPonto
          );

        /*
          A porcentagem usa o total atual como referência.

          Exemplo:
          atual = 1.000
          anterior = 900
          diferença = 10%
        */
        const diferencaPercentual =
          totalSemanaAtual > 0
            ? diferencaAbsoluta /
              totalSemanaAtual
            : 999;

        const fatorCrescimento =
          semana.totalFinalSemana /
          semana.totalAteMesmoPonto;

        return {
          ...semana,
          diferencaAbsoluta,
          diferencaPercentual,
          fatorCrescimento
        };

      })
      .sort(
        (a, b) =>
          a.diferencaPercentual -
          b.diferencaPercentual
      )
      .slice(0, 3);

  // A semana mais parecida recebe o maior peso.
  const pesosBase = [0.5, 0.3, 0.2];

  const pesosUsados =
    pesosBase.slice(
      0,
      semanasSemelhantes.length
    );

  const somaPesos =
    pesosUsados.reduce(
      (soma, peso) => soma + peso,
      0
    );

  const pesosNormalizados =
    pesosUsados.map(
      peso => peso / somaPesos
    );

  const fatorProvavel =
    semanasSemelhantes.reduce(
      (soma, semana, indice) =>
        soma +
        semana.fatorCrescimento *
        pesosNormalizados[indice],
      0
    );

  const projecaoProvavel =
    totalSemanaAtual *
    fatorProvavel;

  const fatoresSemelhantes =
    semanasSemelhantes
      .map(
        semana =>
          semana.fatorCrescimento
      )
      .sort((a, b) => a - b);

  const fatorConservador =
    fatoresSemelhantes[0];

  const fatorOtimista =
    fatoresSemelhantes[
      fatoresSemelhantes.length - 1
    ];

  let projecaoConservadora =
    totalSemanaAtual *
    fatorConservador;

  let projecaoOtimista =
    totalSemanaAtual *
    fatorOtimista;

  /*
    Garante a ordem correta dos três cenários,
    mesmo quando os fatores históricos oscilarem.
  */
  projecaoConservadora =
    Math.min(
      projecaoConservadora,
      projecaoProvavel
    );

  projecaoOtimista =
    Math.max(
      projecaoOtimista,
      projecaoProvavel
    );

  const diferencaMediaSemelhanca =
    semanasSemelhantes.reduce(
      (soma, semana) =>
        soma +
        semana.diferencaPercentual,
      0
    ) / semanasSemelhantes.length;

  let confianca = "baixa";

  if (
    semanasSemelhantes.length === 3 &&
    diferencaMediaSemelhanca <= 0.20
  ) {
    confianca = "alta";
  } else if (
    semanasSemelhantes.length >= 2 &&
    diferencaMediaSemelhanca <= 0.40
  ) {
    confianca = "média";
  }

  return {
    totalSemanaAtual,

    projecaoConservadora,
    projecaoProvavel,
    projecaoOtimista,

    fatorProvavel,

    semanasUsadas:
      semanasSemelhantes.length,

    confianca,
    diferencaMediaSemelhanca,

    semanasSemelhantes
  };
}

function atualizarAssistenteMMS() {
  if (!usuarioAtual) return;

  let cardAssistente =
    document.querySelector(".assistente-mms-card");

  let tituloEl =
    document.getElementById("assistenteTitulo");

  let linha1El =
    document.getElementById("assistenteLinha1");

  let linha2El =
    document.getElementById("assistenteLinha2");

  let insightEl =
    document.getElementById("assistenteInsight1");

  // INTEL item 18: selo do Farol do aviso escolhido.
  let farolEl =
    document.getElementById("assistenteFarol");

  if (!tituloEl || !linha1El || !linha2El) return;

  const mostrarFarolINTEL = farol => {
    if (!farolEl) return;
    const selos = {
      verde: "🟢 Farol verde",
      amarelo: "🟡 Farol amarelo",
      vermelho: "🔴 Farol vermelho",
      neutro: "⚪ Farol neutro"
    };
    farolEl.innerText = selos[farol] || selos.neutro;
    farolEl.style.display = "";
  };

  if (cardAssistente) {
    cardAssistente.classList.remove(
      "assistente-verde",
      "assistente-amarelo",
      "assistente-vermelho",
      "assistente-neutro"
    );
  }

  let meta =
    Number((dadosUsuario && dadosUsuario.metaSemanal) || 0);

    const analiseHistorica =
  analisarHistoricoSemanal(
    corridasFirebase,
    usuarioAtual
  );
  const projecaoHistorica =
  calcularProjecaoHistorica(
    corridasFirebase,
    usuarioAtual
  );



  let minhasSemana =
    corridasFirebase.filter(item =>
      (
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email
      ) &&
      estaNaSemanaAtual(item.data)
    );

  let totalSemana =
    minhasSemana.reduce(
      (soma, item) => soma + Number(item.valor || 0),
      0
    );

  // MAT6 item 1: meta é faturamento; gastos da semana não
  // somam por cima da meta também no Assistente.
  let metaReal = meta;

  let diasTrabalhados =
    new Set(minhasSemana.map(item => item.data)).size;

  let mediaDiaria =
    diasTrabalhados > 0
      ? totalSemana / diasTrabalhados
      : 0;

  const hoje = new Date();

  // INTEL itens 1 e 2: padrão de trabalho do motorista,
  // projeção em cenários com confiança e quanto falta por
  // dia trabalhado e por hora. O reserva antigo (média × 7)
  // inflava quem folga; agora usa os dias normais dele.
  let minhasTodasIntel = minhasCorridasINTEL();
  let jaTrabalhouHojeIntel = minhasSemana.some(
    item => item.data === chaveDataLocal(hoje)
  );
  let padraoIntel = padraoTrabalhoINTEL(minhasTodasIntel, hoje);
  let projecaoIntel = projecaoSemanaINTEL({
    totalSemana,
    mediaDiaria,
    projecaoHistorica,
    padrao: padraoIntel,
    hoje,
    jaTrabalhouHoje: jaTrabalhouHojeIntel
  });
  let projecaoFinal = projecaoIntel.provavel;

let faltaParaMeta =
  Math.max(0, metaReal - totalSemana);

let faltaIntel = faltaPorDiaHoraINTEL({
  falta: faltaParaMeta,
  lancamentos: minhasTodasIntel,
  hoje,
  jaTrabalhouHoje: jaTrabalhouHojeIntel
});

let diasRestantes = faltaIntel.diasEsperados;

let necessarioPorDia = faltaIntel.porDia;

  // INTEL itens 1 e 2: linhas extras do assistente com os
  // cenários, a confiança e o falta por dia/hora, sem
  // pressão e deixando claro que previsão não é promessa.
  let intelEl = document.getElementById("assistenteIntel");
  if (intelEl) {
    // VISUAL item 8: mesmos cenários e mesma frase do falta,
    // agora em mini-cartões com selo de confiança para ler de
    // relance. Só entram valores formatados e palavras fixas.
    let partesIntel = [];
    if (!projecaoIntel.semDados && totalSemana > 0) {
      partesIntel.push(
        '<div class="visual-cenarios-topo">' +
          '<span class="visual-cenarios-titulo">📊 Projeção da semana</span>' +
          `<span class="visual-selo-confianca">confiança ${projecaoIntel.confianca}</span>` +
        "</div>" +
        '<div class="visual-cenarios">' +
          '<div class="visual-cenario">' +
            '<small>Conservadora</small>' +
            `<strong class="visual-valor">${formatarMoeda(projecaoIntel.conservadora)}</strong>` +
          "</div>" +
          '<div class="visual-cenario visual-cenario-provavel">' +
            '<small>Provável</small>' +
            `<strong class="visual-valor">${formatarMoeda(projecaoIntel.provavel)}</strong>` +
          "</div>" +
          '<div class="visual-cenario">' +
            '<small>Otimista</small>' +
            `<strong class="visual-valor">${formatarMoeda(projecaoIntel.otimista)}</strong>` +
          "</div>" +
        "</div>" +
        '<p class="visual-intel-nota">Previsão pelo seu histórico, não é promessa.</p>'
      );
    }
    if (meta > 0 && faltaParaMeta > 0 && faltaIntel.diasEsperados > 0) {
      // MAT6 item 1: única explicação da falta no cartão,
      // rotulada como meta de faturamento (sem somar gastos).
      let linhaFalta = faltaIntel.peloPadrao
        ? `🎯 Faltam <strong class="visual-valor">${formatarMoeda(faltaParaMeta)}</strong> para a meta de faturamento da semana: cerca de <strong class="visual-valor">${formatarMoeda(faltaIntel.porDia)}</strong> por dia trabalhado nos seus dias normais até domingo`
        : `🎯 Faltam <strong class="visual-valor">${formatarMoeda(faltaParaMeta)}</strong> para a meta de faturamento da semana: cerca de <strong class="visual-valor">${formatarMoeda(faltaIntel.porDia)}</strong> por dia até domingo (ainda estou aprendendo seu padrão)`;
      if (faltaIntel.horasPorDia !== null) {
        linhaFalta +=
          `, umas ${faltaIntel.horasPorDia.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}h por dia no seu ritmo de <strong class="visual-valor">${formatarMoeda(faltaIntel.ganhoHora)}/h</strong>`;
      }
      partesIntel.push(`<p class="visual-falta">${linhaFalta}.</p>`);
    }
    intelEl.innerHTML = partesIntel.join("");
    intelEl.style.display = partesIntel.length ? "block" : "none";
  }

  let diferenca =
    projecaoFinal - metaReal;

  let falta =
    Math.abs(diferenca);

  let rankingSemana = ranking;
    

  let posicaoUsuario =
  rankingSemana.findIndex(item =>
    item.uid === usuarioAtual.uid ||
    item.email === usuarioAtual.email
  );

  let textoRanking = "";

  if (posicaoUsuario >= 0) {
    let posicaoReal = posicaoUsuario + 1;
    let usuarioRanking = rankingSemana[posicaoUsuario];
    let acima = rankingSemana[posicaoUsuario - 1];
    let abaixo = rankingSemana[posicaoUsuario + 1];

    if (posicaoReal === 1) {
      let vantagem =
        abaixo ? usuarioRanking.valor - abaixo.valor : 0;

      textoRanking =
        abaixo
          ? `🏆 Você lidera a semana com ${formatarMoeda(vantagem)} de vantagem.`
          : "🏆 Você está liderando a semana.";
    } else {
      let faltaParaSubir =
        acima ? acima.valor - usuarioRanking.valor : 0;

      textoRanking =
        `🏁 Você está em ${posicaoReal}º. Faltam ${formatarMoeda(faltaParaSubir)} para alcançar o ${posicaoReal - 1}º.`;
    }
  } else {
    textoRanking =
      "🏁 Registre corridas para entrar no ranking da semana.";
  }

 let dadosInsight = {
  posicao: posicaoUsuario >= 0 ? posicaoUsuario + 1 : 0,
  faltaPrimeiro: 0,
  faltaSegundo: 0,
  vantagem: 0,
  meta,
  totalSemana,
  projecao: projecaoFinal
};

if (posicaoUsuario >= 0) {
  let usuarioRanking = rankingSemana[posicaoUsuario];
  let primeiro = rankingSemana[0];
  let segundo = rankingSemana[1];
  let acima = rankingSemana[posicaoUsuario - 1];
  let abaixo = rankingSemana[posicaoUsuario + 1];

  if (primeiro && usuarioRanking) {
    dadosInsight.faltaPrimeiro =
      primeiro.valor > usuarioRanking.valor
        ? primeiro.valor - usuarioRanking.valor
        : 0;
  }

  if (segundo && usuarioRanking) {
    dadosInsight.faltaSegundo =
      segundo.valor > usuarioRanking.valor
        ? segundo.valor - usuarioRanking.valor
        : 0;
  }

  if (posicaoUsuario === 0 && abaixo) {
    dadosInsight.vantagem =
      usuarioRanking.valor - abaixo.valor;
  }

  if (acima && usuarioRanking) {
    dadosInsight.faltaAcima =
      acima.valor - usuarioRanking.valor;
  }
}

// INTEL itens 18 e 17: candidatos a aviso do assistente.
// Só o mais importante vira o aviso principal do cartão,
// com o Farol da classe dele. Recorde perto (17) entra na
// disputa e, se não for o principal, pode aparecer na
// faixa, sem pilha de cobrança.
let insightMeta =
  obterInsightMeta(
    meta,
    totalSemana,
    projecaoFinal,
    metaReal,
    necessarioPorDia,
    diasRestantes,
    // VISUAL-FIX: a explicação da falta fica só na linha
    // de inteligência, sem repetir no topo do cartão.
    meta > 0 && faltaParaMeta > 0 && faltaIntel.diasEsperados > 0
  );
let insightRanking =
  obterInsightRanking(dadosInsight);

const recordePerto =
  recordePertoINTEL(minhasTodasIntel, hoje);
let insightRecorde = null;
if (recordePerto) {
  insightRecorde = {
    prioridade: 72,
    tipo: "recorde",
    titulo: "🏅 Recorde perto de bater",
    linha1: recordePerto.tipo === "sequencia"
      ? `Sua sequência está em ${recordePerto.atual} dias. Mais 1 dia e você iguala ${recordePerto.rotulo} (${recordePerto.recorde} dias).`
      : `Faltam ${formatarMoeda(recordePerto.falta)} para igualar ${recordePerto.rotulo} (${formatarMoeda(recordePerto.recorde)}). Você já fez ${recordePerto.percentual}% dele.`,
    linha2: "Sem pressão: é só para você enxergar o quanto está perto.",
    classe: "assistente-amarelo"
  };
}

// INTEL item 18: gasto fora do padrão (item 11) como
// candidato, só o maior, sem repetir a lista de avisos.
let insightGasto = null;
try {
  const foraPadraoAssistente = gastoForaPadraoINTEL(
    (gastosFirebase || []).filter(
      gasto => gasto && (!gasto.uid || gasto.uid === usuarioAtual.uid)
    ),
    hoje
  );
  if (foraPadraoAssistente.alertas.length) {
    const alertaGasto = foraPadraoAssistente.alertas[0];
    const nomeCategoria =
      (typeof NOMES_CATEGORIAS_GASTOS_GH !== "undefined" &&
        NOMES_CATEGORIAS_GASTOS_GH[alertaGasto.categoria]) ||
      alertaGasto.categoria;
    insightGasto = {
      prioridade: 88,
      tipo: "gasto",
      titulo: "💰 Gasto fora do seu padrão",
      linha1:
        `${nomeCategoria} esta semana está ${alertaGasto.percentualAcima}% acima do seu normal ` +
        `(${formatarMoeda(alertaGasto.atual)} contra média de ${formatarMoeda(alertaGasto.mediaSemanal)}).`,
      linha2: "Vale conferir: rodou mais, o preço subiu ou foi um gasto único?",
      classe: "assistente-amarelo"
    };
  }
} catch (erroGastoAssistente) {
  console.warn("INTEL item 18: gasto fora do padrão indisponível", erroGastoAssistente);
}

// INTEL item 18: vencimento de custo fixo próximo como
// candidato. Custo fixo continua só lembrete, fora do
// lucro; aqui é aviso de caixa, não conta nova.
let insightVencimento = null;
try {
  const hojeMeiaNoite = new Date(hoje);
  hojeMeiaNoite.setHours(0, 0, 0, 0);
  let maisProximo = null;
  for (const custo of custosFixosFirebase || []) {
    if (!custo || custo.ativo === false || !custo.proximoVencimento) continue;
    const venc = dataLocalINTEL(custo.proximoVencimento);
    if (!venc) continue;
    const dias = Math.round((venc - hojeMeiaNoite) / 86400000);
    if (dias > 3) continue;
    if (!maisProximo || dias < maisProximo.dias) {
      maisProximo = { custo, dias };
    }
  }
  if (maisProximo) {
    const { custo, dias } = maisProximo;
    const quando = dias < 0
      ? `venceu há ${Math.abs(dias)} ${Math.abs(dias) === 1 ? "dia" : "dias"}`
      : dias === 0 ? "vence hoje"
      : `vence em ${dias} ${dias === 1 ? "dia" : "dias"}`;
    insightVencimento = {
      prioridade: dias <= 1 ? 97 : 84,
      tipo: "vencimento",
      titulo: "🧾 Vencimento chegando",
      linha1:
        `${custo.nome || "Custo fixo"} ${quando} (${formatarMoeda(custo.valorPadrao || 0)}).`,
      linha2: "Lembrete de caixa: custo fixo continua fora do lucro do MMS.",
      classe: dias <= 1 ? "assistente-vermelho" : "assistente-amarelo"
    };
  }
} catch (erroVencimentoAssistente) {
  console.warn("INTEL item 18: vencimento indisponível", erroVencimentoAssistente);
}

let melhorInsight = escolherAvisoAssistenteINTEL([
  insightMeta,
  insightRanking,
  insightRecorde,
  insightGasto,
  insightVencimento
]);

if (insightEl) {
  // INTEL itens 17 e 18: a faixa mostra no máximo um
  // destaque secundário (ranking perto ou recorde perto),
  // e nunca repete o aviso principal do cartão.
  let textoFaixa = gerarInsightAssistente(dadosInsight);
  if (!textoFaixa && insightRecorde &&
      (!melhorInsight || melhorInsight.tipo !== "recorde")) {
    textoFaixa = "🏅 " + insightRecorde.linha1;
  }
  if (melhorInsight && melhorInsight.tipo === "ranking") {
    textoFaixa = "";
  }
  insightEl.innerText = textoFaixa;
  insightEl.style.display =
    textoFaixa ? "" : "none";
}

let insightInicio =
  obterInsightInicio(minhasSemana, meta);

if (insightInicio) {

  tituloEl.innerText =
    insightInicio.titulo;

  linha1El.innerText =
    insightInicio.linha1;

  linha2El.innerText =
    insightInicio.linha2;

  if (cardAssistente) {
    cardAssistente.classList.add(
      insightInicio.classe
    );
  }
  mostrarFarolINTEL("neutro");

  return;
}

if (melhorInsight) {

  tituloEl.innerText = melhorInsight.titulo;
  linha1El.innerText = melhorInsight.linha1;
  linha2El.innerText = melhorInsight.linha2;

  if (cardAssistente) {
    cardAssistente.classList.add(
      melhorInsight.classe
    );
  }
  mostrarFarolINTEL(melhorInsight.farol);

  return;
}

}


function gerarInsightAssistente(dados) {

  // 1 - Ranking (prioridade máxima)
  if (dados.posicao === 2 && dados.faltaPrimeiro > 0) {
    return `🥈 Faltam ${formatarMoeda(dados.faltaPrimeiro)} para assumir a liderança.`;
  }

  if (dados.posicao === 3 && dados.faltaSegundo > 0) {
    return `🥉 Faltam ${formatarMoeda(dados.faltaSegundo)} para alcançar o 2º lugar.`;
  }

  if (dados.posicao === 1 && dados.vantagem > 0) {
    return `🏆 Você lidera com ${formatarMoeda(dados.vantagem)} de vantagem.`;
  }

  // VISUAL-FIX: a faixa não repete mais a falta da meta
  // (já explicada abaixo) nem a projeção (já
  // aparece nos cenários). Sem insight de ranking, a
  // faixa some em vez de mostrar texto genérico.
  return "";
} 

function atualizarLider() {
  let lider = document.getElementById("liderSemana");

  if (!lider || !usuarioAtual) return;

 // SEG: ranking da semana vem dos documentos públicos
 // (grupo do usuário, ou todos se ele não tem grupo).
 let rankingSemana = rankingDaSemanaPublicoSEG(
   rankingPublicoDocs,
   chaveSemanaSEG(chaveDataLocal(new Date())),
   (dadosUsuario && dadosUsuario.grupoId) || ""
 );

  let minhasSemana = corridasFirebase.filter(
    item =>
      (
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email
      ) &&
      estaNaSemanaAtual(item.data)
  );

  let totalUsuario = minhasSemana.reduce(
    (soma, item) => soma + Number(item.valor || 0),
    0
  );

  let corridasUsuario = minhasSemana.reduce(
    (soma, item) => soma + Number(item.corridas || 0),
    0
  );

  if (minhasSemana.length === 0) {
    lider.innerHTML = "";
    return;
  }

  // SEG: posição pelo uid, sem depender de nome/e-mail.
  let posicao = rankingSemana.findIndex(
    item => item.uid === usuarioAtual.uid
  ) + 1;

  if (posicao <= 0) posicao = "-";

  let liderGeral = rankingSemana[0];
  let falta = 0;

  if (liderGeral && liderGeral.valor > totalUsuario) {
    falta = liderGeral.valor - totalUsuario;
  }

  let medalha = "🥉";

  if (posicao === 1) medalha = "🥇";
  if (posicao === 2) medalha = "🥈";
  if (posicao === 3) medalha = "🥉";

  let mensagem =
    posicao === 1
      ? "👑 Você está liderando a semana!"
      : `🔥 Faltam ${formatarMoeda(falta)} para alcançar o líder`;

  lider.innerHTML = `
  <div class="mms-rk-v1">

    <div class="mms-rk-topo">
      🏆 RANKING DA SEMANA — ${dadosUsuario && dadosUsuario.grupoId ? 'Meu grupo' : 'Geral, todos do MMS'}
    </div>

    <div class="mms-rk-conteudo">

      <div class="mms-rk-esquerda">

        <div class="mms-rk-medalha">
          ${medalha}
        </div>

        <div class="mms-rk-textos">

          <div class="mms-rk-posicao">
            ${posicao}º Lugar
          </div>

          <div class="mms-rk-status">
            ${
              posicao === 1
                ? "Você está liderando!"
                : `Faltam ${formatarMoeda(falta)} para o líder`
            }
          </div>

        </div>

      </div>


      <div class="mms-rk-numeros">

        <div class="mms-rk-valor">
          ${formatarMoeda(totalUsuario)}
        </div>

        <div class="mms-rk-corridas">
          ${corridasUsuario} corridas
        </div>

      </div>

    </div>

  </div>
`;
}
function atualizarHallFama() {
  if (!usuarioAtual) return;

  let totalOuro = document.getElementById("totalOuro");
  let totalPrata = document.getElementById("totalPrata");
  let totalBronze = document.getElementById("totalBronze");
  let historicoMedalhas = document.getElementById("historicoMedalhas");
  let totalPodios = document.getElementById("totalPodios");
  let melhorColocacao = document.getElementById("melhorColocacao");
  let totalSemanas = document.getElementById("totalSemanas");
  let taxaPodios = document.getElementById("taxaPodios");

  if (!totalOuro || !totalPrata || !totalBronze || !historicoMedalhas) return;

  // SEG: Hall da Fama usa os totais semanais públicos de cada
  // motorista (semana -> total/corridas), nunca os lançamentos
  // individuais alheios. Com grupo, só membros do grupo atual.
  let semanas = {};
  const grupoIdHall = (dadosUsuario && dadosUsuario.grupoId) || "";
  for (const docPublico of rankingPublicoDocs) {
    if (grupoIdHall && docPublico.grupoId !== grupoIdHall) continue;
    for (const [chaveSemana, semana] of Object.entries(docPublico.semanas || {})) {
      if (!semanas[chaveSemana]) semanas[chaveSemana] = [];
      semanas[chaveSemana].push({
        uid: docPublico.uid || docPublico.id || "",
        valor: numeroSeguro(semana && semana.total),
        corridas: numeroSeguro(semana && semana.corridas)
      });
    }
  }
  // SEG: garante a própria semana mesmo antes do documento
  // público voltar do servidor.
  if (!rankingPublicoDocs.some(d => (d.uid || d.id) === usuarioAtual.uid)) {
    const proprio = montarDocumentoRankingPublicoSEG({
      uid: usuarioAtual.uid,
      nomeExibicao: dadosUsuario?.nomeExibicao || "Motorista",
      grupoId: grupoIdHall,
      metaSemanal: dadosUsuario?.metaSemanal || 0,
      corridas: corridasFirebase
    });
    for (const [chaveSemana, semana] of Object.entries(proprio.semanas)) {
      if (!semanas[chaveSemana]) semanas[chaveSemana] = [];
      semanas[chaveSemana].push({ uid: usuarioAtual.uid, valor: semana.total, corridas: semana.corridas });
    }
  }

  const escopoHall = document.getElementById("escopoHallFama");
  if (escopoHall) {
    escopoHall.textContent = grupoIdHall
      ? "Meu grupo — " + ((dadosUsuario && dadosUsuario.grupoNome) || "minha turma")
      : "Geral — todos os motoristas do MMS";
  }
  let medalhas = [];

  Object.keys(semanas).forEach(chaveSemana => {
    let corridasSemana = semanas[chaveSemana];

    // SEG: posição pelo total semanal público de cada um.
    let rankingSemana = [...corridasSemana].sort((a, b) => b.valor - a.valor);
    let meuRegistro = rankingSemana.find(item => item.uid === usuarioAtual.uid);
    if (!meuRegistro) return;
    let totalUsuario = meuRegistro.valor;
    let posicao =
      rankingSemana.findIndex(item => item.uid === usuarioAtual.uid) + 1;

    if (posicao <= 0) return;

    if (posicao <= 3) {
      medalhas.push({
        semana: chaveSemana,
        posicao,
        valor: totalUsuario,
        medalha:
          posicao === 1
            ? "🥇"
            : posicao === 2
              ? "🥈"
              : "🥉",
        texto:
          posicao === 1
            ? "Ouro"
            : posicao === 2
              ? "Prata"
              : "Bronze"
      });
    }
  });

  medalhas.sort((a, b) => new Date(b.semana) - new Date(a.semana));
  /* =====================================================
   SEQUÊNCIA DE CAMPEÃO
   ===================================================== */

/*
  Para calcular sequência precisamos trabalhar
  da semana mais antiga para a mais nova.
*/
let medalhasCronologicas = [...medalhas]
  .sort(
    (a, b) =>
      new Date(a.semana + "T00:00:00") -
      new Date(b.semana + "T00:00:00")
  );


let sequenciaAtualOuro = 0;
let recordeSequenciaOuro = 0;

let semanaOuroAnterior = null;


/*
  Verifica se duas semanas são realmente consecutivas.
*/
function semanasSaoConsecutivas(semanaAnterior, semanaAtual) {

  if (!semanaAnterior || !semanaAtual) {
    return false;
  }

  let anterior =
    new Date(semanaAnterior + "T00:00:00");

  let atual =
    new Date(semanaAtual + "T00:00:00");

  let diferencaDias =
    Math.round(
      (atual - anterior) /
      (1000 * 60 * 60 * 24)
    );

  return diferencaDias === 7;
}


/*
  Percorre o histórico.
*/
medalhasCronologicas.forEach(item => {

  if (item.posicao === 1) {

    if (
      semanaOuroAnterior &&
      semanasSaoConsecutivas(
        semanaOuroAnterior,
        item.semana
      )
    ) {

      sequenciaAtualOuro++;

    } else {

      sequenciaAtualOuro = 1;

    }


    semanaOuroAnterior = item.semana;


    if (sequenciaAtualOuro > recordeSequenciaOuro) {
      recordeSequenciaOuro = sequenciaAtualOuro;
    }

  } else {

    /*
      Prata ou bronze quebra a sequência.
    */
    sequenciaAtualOuro = 0;
    semanaOuroAnterior = null;

  }

});
function obterTituloCampeao(sequencia) {

  const titulos = {
    2: "Bicampeão",
    3: "Tricampeão",
    4: "Tetracampeão",
    5: "Pentacampeão",
    6: "Hexacampeão",
    7: "Heptacampeão",
    8: "Octacampeão",
    9: "Eneacampeão",
    10: "Decacampeão"
  };

  if (sequencia < 2) {
    return null;
  }

  return (
    titulos[sequencia] ||
    `${sequencia}x Campeão`
  );
}


let tituloAtual =
  obterTituloCampeao(sequenciaAtualOuro);

let tituloRecorde =
  obterTituloCampeao(recordeSequenciaOuro);

  /* =====================================================
   CARD DE SEQUÊNCIA DE CAMPEÃO
   ===================================================== */

let tituloSequenciaCampeao =
  document.getElementById("tituloSequenciaCampeao");

let textoSequenciaCampeao =
  document.getElementById("textoSequenciaCampeao");

let sequenciaCampeaoAtual =
  document.getElementById("sequenciaCampeaoAtual");

let recordeSequenciaCampeao =
  document.getElementById("recordeSequenciaCampeao");

let iconesSequenciaCampeao =
  document.getElementById("iconesSequenciaCampeao");


if (sequenciaCampeaoAtual) {
  sequenciaCampeaoAtual.innerText =
    sequenciaAtualOuro;
}


if (recordeSequenciaCampeao) {
  recordeSequenciaCampeao.innerText =
    recordeSequenciaOuro;
}


/* ÍCONES DE OURO */

if (iconesSequenciaCampeao) {

  if (sequenciaAtualOuro >= 2) {

    iconesSequenciaCampeao.innerText =
      "🥇".repeat(
        Math.min(sequenciaAtualOuro, 10)
      );

  } else {

    iconesSequenciaCampeao.innerText = "🏆";

  }

}


/* TÍTULO E TEXTO */

if (
  tituloSequenciaCampeao &&
  textoSequenciaCampeao
) {

  if (sequenciaAtualOuro >= 2) {

    tituloSequenciaCampeao.innerText =
      `👑 ${tituloAtual}`;

    textoSequenciaCampeao.innerText =
      `${sequenciaAtualOuro} semanas consecutivas em 1º lugar.`;

  } else if (sequenciaAtualOuro === 1) {

    tituloSequenciaCampeao.innerText =
      "🏆 Campeão da última semana";

    textoSequenciaCampeao.innerText =
      "Conquiste o próximo ouro para se tornar Bicampeão.";

  } else {

    tituloSequenciaCampeao.innerText =
      "Em busca do Bicampeonato";

    textoSequenciaCampeao.innerText =
      "Conquiste dois primeiros lugares em semanas seguidas.";

  }

}


/* MOSTRA O RECORDE HISTÓRICO */

if (
  recordeSequenciaCampeao &&
  tituloRecorde &&
  recordeSequenciaOuro >= 2
) {

  recordeSequenciaCampeao.innerText =
    `${recordeSequenciaOuro} • ${tituloRecorde}`;

}

  let ouro = medalhas.filter(item => item.posicao === 1).length;
  let prata = medalhas.filter(item => item.posicao === 2).length;
  let bronze = medalhas.filter(item => item.posicao === 3).length;

  totalOuro.innerText = ouro;
  totalPrata.innerText = prata;
  totalBronze.innerText = bronze;

  if (medalhas.length === 0) {
  historicoMedalhas.innerHTML =
    "<p>Nenhuma medalha conquistada ainda.</p>";
} else {
  let meses = {};

  medalhas.forEach(item => {
    let data = new Date(item.semana + "T00:00:00");

    let nomeMes = data.toLocaleDateString("pt-BR", {
      month: "long",
      year: "numeric"
    });

    nomeMes =
      nomeMes.charAt(0).toUpperCase() + nomeMes.slice(1);

    if (!meses[nomeMes]) {
      meses[nomeMes] = [];
    }

    meses[nomeMes].push(item);
  });

  historicoMedalhas.innerHTML =
    Object.keys(meses).map(mes => `
      <div class="grupo-medalhas">

        <h3 class="titulo-mes">📅 ${mes}</h3>

        <div class="lista-medalhas">
          ${meses[mes].map(item => `
            <div class="medalha-item">
              <strong>${item.medalha} ${item.texto}</strong>

              <small>
                ${item.posicao}º lugar — ${formatarData(item.semana)}
              </small>

              <span>
                ${formatarMoeda(item.valor)}
              </span>
            </div>
          `).join("")}
        </div>

      </div>
    `).join("");
}

  let melhor = medalhas.length > 0
    ? Math.min(...medalhas.map(item => item.posicao))
    : "-";

  let totalSemanasDisputadas = Object.keys(semanas).length;

  if (totalPodios) totalPodios.innerText = medalhas.length;
  if (melhorColocacao) {
    melhorColocacao.innerText =
      melhor === "-" ? "-" : `${melhor}º lugar`;
  }
  if (totalSemanas) totalSemanas.innerText = totalSemanasDisputadas;

  if (taxaPodios) {
    let taxa =
      totalSemanasDisputadas > 0
        ? Math.round((medalhas.length / totalSemanasDisputadas) * 100)
        : 0;

    taxaPodios.innerText = `${taxa}%`;
  }
}

function atualizarMetricas() {
  if (!usuarioAtual) return;

  let minhasSemana = corridasFirebase.filter(
    item =>
      (
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email
      ) &&
      estaNaSemanaAtual(item.data)
  );

  let corridasSemana = minhasSemana.reduce(
    (soma, item) => soma + Number(item.corridas || 0),
    0
  );

  // TELA-FIX: HOJE, SEMANA e SOBROU saem do mesmo cálculo
  // (calcularResumoHomeTela), recalculado inteiro toda vez que
  // corridas ou gastos chegam — ordem de carregamento não
  // troca os valores. Gastos da semana do próprio usuário,
  // mesma base da aba de gastos; custos fixos ficam fora
  // (decisão do Andre). Sem lançamento hoje, HOJE é R$ 0,00.
  let meusGastosSemana = (gastosFirebase || []).filter(item =>
    item &&
    (!item.uid || item.uid === usuarioAtual.uid) &&
    estaNaSemanaAtual(item.data)
  );

  let resumoHomeTela = calcularResumoHomeTela(
    minhasSemana,
    meusGastosSemana,
    chaveDataLocal(new Date())
  );

  let totalSemanaValor = resumoHomeTela.semana;
  let totalHojeValor = resumoHomeTela.hoje;
  let sobrouVerdadeValor = resumoHomeTela.sobrou;


  let hoje = new Date();
  let mesAtual = hoje.getMonth();
  let anoAtual = hoje.getFullYear();

  let minhasMes = corridasFirebase.filter(item => {
    if (!item.data) return false;

    let data = new Date(item.data + "T00:00:00");

    return (
      (
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email
      ) &&
      data.getMonth() === mesAtual &&
      data.getFullYear() === anoAtual
    );
  });

  let totalMesValor = minhasMes.reduce(
    (soma, item) => soma + numeroSeguro(item.valor),
    0
  );
  let metaDesafioCorridas = 50;
let metaDesafioGanhos = 2000;
let metaDesafioDias = 5;

let diasTrabalhadosSemana = new Set(
  minhasSemana.map(item => item.data)
).size;
let mediaDiariaSemana = 0;

if (diasTrabalhadosSemana > 0) {
  mediaDiariaSemana =
    totalSemanaValor / diasTrabalhadosSemana;
}

let mediaDiariaHome =
  document.getElementById("mediaDiariaHome");

if (mediaDiariaHome) {
  mediaDiariaHome.innerText =
    formatarMoeda(mediaDiariaSemana);
}

// C13: ganho por hora médio da semana, só dos dias com horário.
let ganhoHoraHome =
  document.getElementById("ganhoPorHoraHome");

if (ganhoHoraHome) {
  let mediaHoraSemana = ganhoPorHoraMedio(minhasSemana);
  ganhoHoraHome.innerText =
    mediaHoraSemana === null
      ? "Informe o horário no lançamento"
      : formatarMoeda(mediaHoraSemana) + "/h";
  // C13: convite em fonte menor para caber no cartão sem sobrepor o rótulo.
  ganhoHoraHome.classList.toggle(
    "ganho-hora-convite",
    mediaHoraSemana === null
  );
}



// A2: dias que faltam no calendário até domingo, sem contar hoje
// se o motorista já lançou hoje (hoje já está no total).
let trabalhouHojeSemana = minhasSemana.some(
  item => item.data === chaveDataLocal(new Date())
);
let diasRestantes = Math.max(
  0,
  diasRestantesNaSemana(new Date()) - (trabalhouHojeSemana ? 1 : 0)
);

// INTEL item 2: projeção simples pelos dias que o motorista
// costuma trabalhar, não por todos os dias até domingo.
let restantesIntelMetricas = diasEsperadosRestantesINTEL(
  padraoTrabalhoINTEL(minhasCorridasINTEL(), new Date()),
  new Date(),
  trabalhouHojeSemana
);
let projecaoFinal =
  totalSemanaValor +
  (mediaDiariaSemana * restantesIntelMetricas.dias);

let progressoCorridasDesafio = Math.min(
  100,
  Math.round((corridasSemana / metaDesafioCorridas) * 100)
);

let progressoGanhosDesafio = Math.min(
  100,
  Math.round((totalSemanaValor / metaDesafioGanhos) * 100)
);

let progressoDiasDesafio = Math.min(
  100,
  Math.round((diasTrabalhadosSemana / metaDesafioDias) * 100)
);

let desafioCorridasTexto = document.getElementById("desafioCorridasTexto");
let barraDesafioCorridas = document.getElementById("barraDesafioCorridas");
let porcentagemDesafioCorridas = document.getElementById("porcentagemDesafioCorridas");

let desafioGanhosTexto = document.getElementById("desafioGanhosTexto");
let barraDesafioGanhos = document.getElementById("barraDesafioGanhos");
let porcentagemDesafioGanhos = document.getElementById("porcentagemDesafioGanhos");

let desafioDiasTexto = document.getElementById("desafioDiasTexto");
let barraDesafioDias = document.getElementById("barraDesafioDias");
let porcentagemDesafioDias = document.getElementById("porcentagemDesafioDias");

if (desafioCorridasTexto) {
  desafioCorridasTexto.innerText =
    `${corridasSemana} / ${metaDesafioCorridas} corridas`;
}

if (barraDesafioCorridas) {
  barraDesafioCorridas.style.width =
    `${progressoCorridasDesafio}%`;
}

if (porcentagemDesafioCorridas) {
  porcentagemDesafioCorridas.innerText =
    `${progressoCorridasDesafio}%`;
}

if (desafioGanhosTexto) {
  desafioGanhosTexto.innerText =
    `${formatarMoeda(totalSemanaValor)} / ${formatarMoeda(metaDesafioGanhos)}`;
}

if (barraDesafioGanhos) {
  barraDesafioGanhos.style.width =
    `${progressoGanhosDesafio}%`;
}

if (porcentagemDesafioGanhos) {
  porcentagemDesafioGanhos.innerText =
    `${progressoGanhosDesafio}%`;
}

if (desafioDiasTexto) {
  desafioDiasTexto.innerText =
    `${diasTrabalhadosSemana} / ${metaDesafioDias} dias`;
}

if (barraDesafioDias) {
  barraDesafioDias.style.width =
    `${progressoDiasDesafio}%`;
}

if (porcentagemDesafioDias) {
  porcentagemDesafioDias.innerText =
    `${progressoDiasDesafio}%`;
}
  let totalUber = minhasSemana
  .filter(item => item.origem === "Uber")
  .reduce((soma, item) => soma + numeroSeguro(item.valor), 0);

let total99 = minhasSemana
  .filter(item => item.origem === "99")
  .reduce((soma, item) => soma + numeroSeguro(item.valor), 0);

let totalParticular = minhasSemana
  .filter(item => item.origem === "Particular")
  .reduce((soma, item) => soma + numeroSeguro(item.valor), 0);

  // TELA-FIX: id próprio do HOJE (antes era homeTotal, que o
  // script antigo usava para o total da semana).
  let hojeHomeValor = document.getElementById("hojeHomeValor");
  let faltamMetaHome =document.getElementById("faltamMetaHome");
let cardPrincipal =document.querySelector(".card-principal-v2");
  let totalSemana = document.getElementById("totalSemana");
  let totalCorridas = document.getElementById("totalCorridas");
  let mediaCorridaGrafico = document.getElementById("mediaCorridaGrafico");
let melhorDiaGrafico = document.getElementById("melhorDiaGrafico");
  let totalUberEl = document.getElementById("totalUber");
let total99El = document.getElementById("total99");
let totalParticularEl = document.getElementById("totalParticular");
let porcentagemUberEl = document.getElementById("porcentagemUber");
let porcentagem99El = document.getElementById("porcentagem99");
let porcentagemParticularEl = document.getElementById("porcentagemParticular");

 let totalCorridasHome = document.getElementById("totalCorridasHome");
let statusMetaHome = document.getElementById("statusMetaHome");
let barraMetaHome = document.getElementById("barraMetaHome");
let metaHomeValor = document.getElementById("metaHomeValor");

let metaSemanal = Number((dadosUsuario && dadosUsuario.metaSemanal) || 0);

let progressoMeta = 0;

if (metaSemanal > 0) {
  // A5: sem teto aqui, para o título de 120% ser alcançável.
  progressoMeta =
    Math.round((totalSemanaValor / metaSemanal) * 100);
}

// TELA-FIX: destaque do cartão principal é o valor de HOJE
// (hojeHomeValor); o total da semana vai na linha da meta
// (semanaHomeValor). Ids separados, sem reaproveitar o antigo.
if (hojeHomeValor) hojeHomeValor.innerText = formatarMoeda(totalHojeValor);

let semanaHomeValor = document.getElementById("semanaHomeValor");
if (semanaHomeValor) {
  semanaHomeValor.innerText =
    `Semana: ${formatarMoeda(totalSemanaValor)}`;
}

// TELA: cartão "Sobrou de verdade"; negativo em vermelho,
// sem esconder o prejuízo.
let sobrouVerdadeHome = document.getElementById("sobrouVerdadeHome");
let sobrouVerdadeCard = document.getElementById("sobrouVerdadeCard");
if (sobrouVerdadeHome) {
  sobrouVerdadeHome.innerText = formatarMoeda(sobrouVerdadeValor);
}
if (sobrouVerdadeCard) {
  sobrouVerdadeCard.classList.toggle(
    "tela-sobrou-negativo",
    sobrouVerdadeValor < 0
  );
}
if (totalSemana) totalSemana.innerText = formatarMoeda(totalSemanaValor);
if (totalCorridas) totalCorridas.innerText = corridasSemana;
let mediaGrafico =
  corridasSemana > 0 ? totalSemanaValor / corridasSemana : 0;

if (mediaCorridaGrafico) {
  mediaCorridaGrafico.innerText = formatarMoeda(mediaGrafico);
}

let mapaDiasGrafico = {};

minhasSemana.forEach(item => {
  if (!mapaDiasGrafico[item.data]) {
    mapaDiasGrafico[item.data] = 0;
  }

  mapaDiasGrafico[item.data] += Number(item.valor || 0);
});

let melhorDataGrafico = null;

Object.keys(mapaDiasGrafico).forEach(data => {
  if (
    !melhorDataGrafico ||
    mapaDiasGrafico[data] > mapaDiasGrafico[melhorDataGrafico]
  ) {
    melhorDataGrafico = data;
  }
});

if (melhorDiaGrafico) {
  melhorDiaGrafico.innerText = melhorDataGrafico
    ? formatarData(melhorDataGrafico)
    : "-";
}

if (totalCorridasHome) totalCorridasHome.innerText = corridasSemana;
if (statusMetaHome) statusMetaHome.innerText = `${progressoMeta}%`;




let conquistaSequencia =
  document.getElementById("conquistaSequencia");

let conquistaFaturamento =
  document.getElementById("conquistaFaturamento");

let conquistaCorridas =
  document.getElementById("conquistaCorridas");

let conquistaMeta =
  document.getElementById("conquistaMeta");

let corridasMes = minhasMes.reduce(
  (soma, item) => soma + Number(item.corridas || 0),
  0
);

// A4: sequência de dias seguidos no mês, não só dias rodados.
let diasMes = maiorSequenciaDias(
  minhasMes.map(item => item.data)
);

// 🔥 Consistência
let tituloConsistencia = "Em progresso";

if (diasMes >= 30) {
  tituloConsistencia = "Motorista Lendário";
} else if (diasMes >= 21) {
  tituloConsistencia = "Incansável";
} else if (diasMes >= 14) {
  tituloConsistencia = "Determinado";
} else if (diasMes >= 7) {
  tituloConsistencia = "Persistente";
}

// 🚗 Corridas
let tituloCorridas = "Em progresso";

if (corridasMes >= 600) {
  tituloCorridas = "Rei da Estrada";
} else if (corridasMes >= 500) {
  tituloCorridas = "Mestre das Corridas";
} else if (corridasMes >= 250) {
  tituloCorridas = "Estradeiro";
} else if (corridasMes >= 100) {
  tituloCorridas = "Rodador";
}

// 💰 Faturamento
let tituloFaturamento = "Em progresso";

if (totalMesValor >= 10000) {
  tituloFaturamento = "Mestre do Faturamento";
} else if (totalMesValor >= 7500) {
  tituloFaturamento = "Magnata";
} else if (totalMesValor >= 5000) {
  tituloFaturamento = "Empresário";
} else if (totalMesValor >= 2500) {
  tituloFaturamento = "Faturador";
}

// 🎯 Meta
let tituloMeta = "Em progresso";

if (progressoMeta >= 120) {
  tituloMeta = "Além da Meta";
} else if (progressoMeta >= 100) {
  tituloMeta = "Meta Cumprida";
} else if (progressoMeta >= 75) {
  tituloMeta = "Disciplinado";
} else if (progressoMeta >= 50) {
  tituloMeta = "Focado";
}

// Próximo nível - Consistência
let proximoConsistencia = "👑 Completo";

if (diasMes < 7) {
  proximoConsistencia = `7 dias`;
} else if (diasMes < 14) {
  proximoConsistencia = `14 dias`;
} else if (diasMes < 21) {
  proximoConsistencia = `21 dias`;
} else if (diasMes < 30) {
  proximoConsistencia = `30 dias`;
}

// Próximo nível - Corridas
let proximoCorridas = "👑 Completo";

if (corridasMes < 100) {
  proximoCorridas = `100`;
} else if (corridasMes < 250) {
  proximoCorridas = `250`;
} else if (corridasMes < 500) {
  proximoCorridas = `500`;
} else if (corridasMes < 600) {
  proximoCorridas = `600`;
}

// Próximo nível - Faturamento
let proximoFaturamento = "👑 Completo";

if (totalMesValor < 2500) {
  proximoFaturamento = formatarMoeda(2500);
} else if (totalMesValor < 5000) {
  proximoFaturamento = formatarMoeda(5000);
} else if (totalMesValor < 7500) {
  proximoFaturamento = formatarMoeda(7500);
} else if (totalMesValor < 10000) {
  proximoFaturamento = formatarMoeda(10000);
}

// Próximo nível - Meta
let proximoMeta = "👑 Completo";

if (progressoMeta < 50) {
  proximoMeta = "50%";
} else if (progressoMeta < 75) {
  proximoMeta = "75%";
} else if (progressoMeta < 100) {
  proximoMeta = "100%";
} else if (progressoMeta < 120) {
  proximoMeta = "120%";
}

if (conquistaSequencia) {
  conquistaSequencia.innerText =
    `${tituloConsistencia}\n${diasMes}/${proximoConsistencia}`;
}

if (conquistaFaturamento) {
  conquistaFaturamento.innerText =
    `${tituloFaturamento}\n${formatarMoeda(totalMesValor)}`;
}

if (conquistaCorridas) {
  conquistaCorridas.innerText =
    `${tituloCorridas}\n${corridasMes}/${proximoCorridas}`;
}

if (conquistaMeta) {
  conquistaMeta.innerText =
    `${tituloMeta}\n${progressoMeta}%/${proximoMeta}`;
}
// LIMPA CORES ANTIGAS
document.querySelectorAll(".conquista-box").forEach(card => {
  card.classList.remove(
    "raro-verde",
    "raro-azul",
    "raro-roxo",
    "raro-dourado"
  );
});

let cardsConquista =
  document.querySelectorAll(".conquista-box");

// 🔥 Consistência
if (cardsConquista[0]) {

  if (diasMes >= 30) {
    cardsConquista[0].classList.add("raro-dourado");
  } else if (diasMes >= 21) {
    cardsConquista[0].classList.add("raro-roxo");
  } else if (diasMes >= 14) {
    cardsConquista[0].classList.add("raro-azul");
  } else {
    cardsConquista[0].classList.add("raro-verde");
  }

}

// 💰 Faturamento
if (cardsConquista[1]) {

  if (totalMesValor >= 10000) {
    cardsConquista[1].classList.add("raro-dourado");
  } else if (totalMesValor >= 7500) {
    cardsConquista[1].classList.add("raro-roxo");
  } else if (totalMesValor >= 5000) {
    cardsConquista[1].classList.add("raro-azul");
  } else {
    cardsConquista[1].classList.add("raro-verde");
  }

}

// 🚗 Corridas
if (cardsConquista[2]) {

  if (corridasMes >= 600) {
    cardsConquista[2].classList.add("raro-dourado");
  } else if (corridasMes >= 500) {
    cardsConquista[2].classList.add("raro-roxo");
  } else if (corridasMes >= 250) {
    cardsConquista[2].classList.add("raro-azul");
  } else {
    cardsConquista[2].classList.add("raro-verde");
  }

}

// 🎯 Meta
if (cardsConquista[3]) {

  if (progressoMeta >= 120) {
    cardsConquista[3].classList.add("raro-dourado");
  } else if (progressoMeta >= 100) {
    cardsConquista[3].classList.add("raro-roxo");
  } else if (progressoMeta >= 75) {
    cardsConquista[3].classList.add("raro-azul");
  } else {
    cardsConquista[3].classList.add("raro-verde");
  }

}

if (barraMetaHome)
  barraMetaHome.style.width = `${Math.min(100, progressoMeta)}%`;

if (metaHomeValor)
  metaHomeValor.innerText = formatarMoeda(metaSemanal);

if (faltamMetaHome) {

  if (metaSemanal <= 0) {

    faltamMetaHome.innerText =
      "Defina uma meta semanal";

  } else if (totalSemanaValor < metaSemanal) {

    faltamMetaHome.innerText =
      `🎯 Faltam ${formatarMoeda(metaSemanal - totalSemanaValor)} para sua meta`;

    cardPrincipal?.classList.remove("meta-concluida");

  } else if (totalSemanaValor === metaSemanal) {

    faltamMetaHome.innerText =
      "🏆 Meta concluída!";

    cardPrincipal?.classList.add("meta-concluida");

  } else {

    faltamMetaHome.innerText =
      `🚀 Você ultrapassou a meta em ${formatarMoeda(totalSemanaValor - metaSemanal)}`;

    cardPrincipal?.classList.add("meta-concluida");

  }

}

 let porcentagemUber = totalSemanaValor > 0
  ? Math.round((totalUber / totalSemanaValor) * 100)
  : 0;

let porcentagem99 = totalSemanaValor > 0
  ? Math.round((total99 / totalSemanaValor) * 100)
  : 0;

let porcentagemParticular = totalSemanaValor > 0
  ? Math.round((totalParticular / totalSemanaValor) * 100)
  : 0;

if (totalUberEl) {
  totalUberEl.innerText = formatarMoeda(totalUber);
}

if (total99El) {
  total99El.innerText = formatarMoeda(total99);
}

if (totalParticularEl) {
  totalParticularEl.innerText = formatarMoeda(totalParticular);
}

if (porcentagemUberEl) {
  porcentagemUberEl.innerText = `${porcentagemUber}% do total`;
}

if (porcentagem99El) {
  porcentagem99El.innerText = `${porcentagem99}% do total`;
}

if (porcentagemParticularEl) {
  porcentagemParticularEl.innerText = `${porcentagemParticular}% do total`;
}
}

function obterRankingParaGrafico() {

  // SEG-FIX: gráfico nunca depende só do rankingPublico.
  // A entrada do próprio motorista vem das próprias corridas
  // da semana selecionada; o público, quando disponível, só
  // acrescenta os demais motoristas (total semanal).
  const basePublica = semanaGraficoCarregada
    ? rankingGraficoSemana
    : ranking;

  if (!usuarioAtual) {
    return mesclarRankingGraficoSEG(basePublica, null);
  }

  let minhasSemana;
  if (semanaGraficoCarregada) {
    minhasSemana = corridasGraficoSemana;
  } else {
    const periodo = obterPeriodoSemanaGrafico();
    minhasSemana = corridasFirebase.filter(item => {
      if (!item.data) return false;
      const dataCorrida = new Date(item.data + "T00:00:00");
      return dataCorrida >= periodo.inicio && dataCorrida <= periodo.fim;
    });
  }

  const nome = (dadosUsuario && dadosUsuario.nomeExibicao) ||
    (usuarioAtual.email ? usuarioAtual.email.split("@")[0] : "Motorista");

  return mesclarRankingGraficoSEG(
    basePublica,
    entradaPropriaGraficoSEG(minhasSemana, usuarioAtual.uid, nome)
  );

}
function atualizarInsightSemanaGrafico() {

  if (!usuarioAtual) return;


  let melhorDiaEl =
    document.getElementById(
      "insightMelhorDia"
    );

  let valorEl =
    document.getElementById(
      "insightValor"
    );

  let corridasEl =
    document.getElementById(
      "insightCorridas"
    );

  let msgEl =
    document.querySelector(
      "#graficoTela .insight-msg"
    );


  if (
    !melhorDiaEl ||
    !valorEl ||
    !corridasEl
  ) {
    return;
  }


  let minhasSemana =
    corridasGraficoSemana.filter(item =>
      item.uid === usuarioAtual.uid ||
      item.email === usuarioAtual.email
    );


  let mapaDias = {};

  let totalSemana = 0;


  minhasSemana.forEach(item => {

    if (!item.data) return;


    if (!mapaDias[item.data]) {

      mapaDias[item.data] = {
        valor: 0,
        corridas: 0
      };

    }


    mapaDias[item.data].valor +=
      Number(item.valor || 0);


    mapaDias[item.data].corridas +=
      Number(item.corridas || 0);


    totalSemana +=
      Number(item.valor || 0);

  });


  let melhorData = null;


  Object.keys(
    mapaDias
  ).forEach(data => {

    if (
      !melhorData ||
      mapaDias[data].valor >
      mapaDias[melhorData].valor
    ) {

      melhorData = data;

    }

  });


  if (!melhorData) {

    melhorDiaEl.innerText = "--";

    valorEl.innerText =
      formatarMoeda(0);

    corridasEl.innerText = 0;


    if (msgEl) {

      msgEl.innerText =
        "Nenhum registro nesta semana.";

    }

    return;

  }


  let dadosMelhorDia =
    mapaDias[melhorData];


  melhorDiaEl.innerText =
    formatarData(melhorData);


  valorEl.innerText =
    formatarMoeda(
      dadosMelhorDia.valor
    );


  corridasEl.innerText =
    dadosMelhorDia.corridas;


  let percentual =
    totalSemana > 0
      ? Math.round(
          (
            dadosMelhorDia.valor /
            totalSemana
          ) * 100
        )
      : 0;


  if (msgEl) {

    msgEl.innerText =
      `🚀 Seu melhor dia representou ${percentual}% desta semana.`;

  }

}

function atualizarResumoSemanaGrafico() {

  if (!usuarioAtual) return;


  let minhas =
    corridasGraficoSemana.filter(item =>
      item.uid === usuarioAtual.uid ||
      item.email === usuarioAtual.email
    );


  let total =
    minhas.reduce(
      (soma, item) =>
        soma + Number(item.valor || 0),
      0
    );


  let corridas =
    minhas.reduce(
      (soma, item) =>
        soma + Number(item.corridas || 0),
      0
    );


  let media =
    corridas > 0
      ? total / corridas
      : 0;


  let mapaDias = {};


  minhas.forEach(item => {

    if (!item.data) return;

    if (!mapaDias[item.data]) {
      mapaDias[item.data] = 0;
    }

    mapaDias[item.data] +=
      Number(item.valor || 0);

  });


  let melhorData = null;


  Object.keys(mapaDias).forEach(data => {

    if (
      !melhorData ||
      mapaDias[data] > mapaDias[melhorData]
    ) {
      melhorData = data;
    }

  });


  let totalSemanaEl =
    document.getElementById("totalSemana");

  let totalCorridasEl =
    document.getElementById("totalCorridas");

  let mediaEl =
    document.getElementById("mediaCorridaGrafico");

  let melhorEl =
    document.getElementById("melhorDiaGrafico");


  if (totalSemanaEl) {
    totalSemanaEl.innerText =
      formatarMoeda(total);
  }


  if (totalCorridasEl) {
    totalCorridasEl.innerText =
      corridas;
  }


  if (mediaEl) {
    mediaEl.innerText =
      formatarMoeda(media);
  }


  if (melhorEl) {
    melhorEl.innerText =
      melhorData
        ? formatarData(melhorData)
        : "-";
  }

}

function atualizarResultadoSemanaGrafico() {

  let card =
    document.getElementById(
      "resultadoSemanaGrafico"
    );

  if (!card) return;

  // COMPARACAO-FIX: resultado da semana é a comparação com
  // os outros motoristas. Mostra a lista geral (todos com
  // rankingPublico e lançamento na semana, até 10), o grupo
  // em seção separada quando existe e, se ainda não há
  // outros, explica que eles entram ao abrir o MMS
  // atualizado e lançar o dia. Nome sempre escapado.
  const comparacao = comparacaoGraficoCOMPARACAO;
  const aviso = comparacao && comparacao.aviso
    ? `<p class="comparacao-aviso">${escaparHtmlGRAFICO2(comparacao.aviso)}</p>`
    : "";

  if (
    !rankingGraficoSemana ||
    rankingGraficoSemana.length === 0
  ) {

    card.innerHTML = `
      <h3>🏆 Resultado da Semana</h3>
      <p class="comparacao-alcance">Comparação geral • todos os motoristas do MMS</p>
      <p>
        Nenhum resultado encontrado
        nesta semana.
      </p>
      ${aviso}
    `;

    return;

  }

  let medalhas =
    ["🥇", "🥈", "🥉"];

  const linhaMotorista = (item, index) => {
    let ehUsuario =
      item.uid === usuarioAtual?.uid ||
      item.email === usuarioAtual?.email;
    return `
        <div
          class="resultado-semana-item
          ${ehUsuario ? "usuario-atual" : ""}"
        >
          <span class="resultado-medalha">
            ${medalhas[index] || `${index + 1}º`}
          </span>
          <div class="resultado-motorista">
            <strong>
              ${escaparHtmlGRAFICO2(item.nome)}
            </strong>
            <small>
              ${item.corridas} corridas
            </small>
          </div>
          <strong class="resultado-valor">
            ${formatarMoeda(item.valor)}
          </strong>
        </div>
      `;
  };

  let html = `
    <div class="resultado-semana-topo">

      <div>
        <small>🏆 CAMPEONATO</small>
        <h3>Resultado da Semana</h3>
        <p class="comparacao-alcance">Comparação geral • todos os motoristas do MMS</p>
      </div>

    </div>

    <div class="resultado-semana-ranking">
  `;

  rankingGraficoSemana
    .slice(0, 10)
    .forEach((item, index) => {
      html += linhaMotorista(item, index);
    });

  html += `
    </div>
    ${aviso}
  `;

  // COMPARACAO-FIX3: "Seu grupo" só entra se for diferente
  // da lista geral exibida; mesmas pessoas não se repetem.
  if (
    comparacao &&
    comparacao.grupo &&
    comparacao.grupo.length > 0 &&
    comparacao.mostrarGrupo !== false &&
    !grupoDuplicadoCOMPARACAO(
      rankingGraficoSemana.slice(0, 10),
      comparacao.grupo.slice(0, 10)
    )
  ) {
    html += `
      <p class="comparacao-alcance comparacao-grupo-titulo">Seu grupo</p>
      <div class="resultado-semana-ranking">
    `;
    comparacao.grupo
      .slice(0, 10)
      .forEach((item, index) => {
        html += linhaMotorista(item, index);
      });
    html += `
      </div>
    `;
  }

  card.innerHTML = html;

}
function atualizarComparativoSemanaGrafico() {

  let card =
    document.getElementById(
      "comparativoSemanalCard"
    );

  if (
    !card ||
    !usuarioAtual
  ) {
    return;
  }


  let periodo =
    obterPeriodoSemanaGrafico();


  let inicioSelecionada =
    periodo.inicio;


  let inicioAnterior =
    new Date(
      inicioSelecionada
    );

  inicioAnterior.setDate(
    inicioAnterior.getDate() - 7
  );


  let totalSelecionada = 0;
  let totalAnterior = 0;


  corridasFirebase.forEach(item => {

    if (
      item.uid !== usuarioAtual.uid &&
      item.email !== usuarioAtual.email
    ) {
      return;
    }


    if (!item.data) return;


    let data =
      new Date(
        item.data + "T00:00:00"
      );


    if (
      data >= inicioSelecionada &&
      data < new Date(
        inicioSelecionada.getTime() +
        7 * 24 * 60 * 60 * 1000
      )
    ) {

      totalSelecionada +=
        Number(item.valor || 0);

    } else if (
      data >= inicioAnterior &&
      data < inicioSelecionada
    ) {

      totalAnterior +=
        Number(item.valor || 0);

    }

  });


  let percentual = 0;


  if (totalAnterior > 0) {

    percentual =
      (
        (
          totalSelecionada -
          totalAnterior
        ) /
        totalAnterior
      ) * 100;

  }


  let emoji =
    percentual >= 0
      ? "🔥"
      : "📉";


  let sinal =
    percentual >= 0
      ? "+"
      : "";


  card.innerHTML = `
    <div class="card destaque-home">

      <small>
        Comparação com a semana anterior
      </small>

      <h2>
        ${emoji}
        ${sinal}${percentual.toFixed(1)}%
      </h2>

      <p>
        Semana selecionada:
        ${formatarMoeda(totalSelecionada)}
      </p>

      <p>
        Semana anterior:
        ${formatarMoeda(totalAnterior)}
      </p>

    </div>
  `;

}
async function pesquisarPeriodoHistorico() {

  const dataInicialEl =
    document.getElementById(
      "pesquisaDataInicial"
    );

  const dataFinalEl =
    document.getElementById(
      "pesquisaDataFinal"
    );

  const resultado =
    document.getElementById(
      "resultadoPesquisaPeriodo"
    );

  if (
    !dataInicialEl ||
    !dataFinalEl ||
    !resultado ||
    !usuarioAtual
  ) {
    return;
  }

  const dataInicial =
    dataInicialEl.value;

  const dataFinal =
    dataFinalEl.value;

  if (!dataInicial || !dataFinal) {
    resultado.innerHTML = `
      <div class="card">
        ⚠️ Escolha uma data inicial
        e uma data final.
      </div>
    `;

    return;
  }

  if (dataInicial > dataFinal) {
    resultado.innerHTML = `
      <div class="card">
        ⚠️ A data inicial não pode ser
        maior que a data final.
      </div>
    `;

    return;
  }

  await carregarGastosFirebase();

  const corridasPeriodo =
    corridasFirebase.filter(item => {

      if (!item.data) {
        return false;
      }

      const pertenceAoUsuario =
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email;

      const estaNoPeriodo =
        item.data >= dataInicial &&
        item.data <= dataFinal;

      return (
        pertenceAoUsuario &&
        estaNoPeriodo
      );
    });

  const gastosPeriodo =
    gastosFirebase.filter(item => {

      if (!item.data) {
        return false;
      }

      const pertenceAoUsuario =
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email;

      const estaNoPeriodo =
        item.data >= dataInicial &&
        item.data <= dataFinal;

      return (
        pertenceAoUsuario &&
        estaNoPeriodo
      );
    });

  const faturamento =
    corridasPeriodo.reduce(
      (soma, item) =>
        soma + Number(item.valor || 0),
      0
    );

  const quantidadeCorridas =
    corridasPeriodo.reduce(
      (soma, item) =>
        soma + Number(item.corridas || 0),
      0
    );

  const totalGastos =
    gastosPeriodo.reduce(
      (soma, item) =>
        soma + Number(item.valor || 0),
      0
    );

  const lucroLiquido =
    faturamento - totalGastos;

  const mediaPorCorrida =
    quantidadeCorridas > 0
      ? faturamento / quantidadeCorridas
      : 0;

  resultado.innerHTML = `
    <div class="card">

      <h3>📊 Resultado do período</h3>

      <p>
        💰 Faturamento:
        <strong>
          ${formatarMoeda(faturamento)}
        </strong>
      </p>

      <p>
        🧾 Gastos:
        <strong>
          ${formatarMoeda(totalGastos)}
        </strong>
      </p>

      <p>
        📈 Lucro líquido:
        <strong>
          ${formatarMoeda(lucroLiquido)}
        </strong>
      </p>

      <p>
        🚗 Corridas:
        <strong>
          ${quantidadeCorridas}
        </strong>
      </p>

      <p>
        🎯 Média por corrida:
        <strong>
          ${formatarMoeda(mediaPorCorrida)}
        </strong>
      </p>

    </div>
  `;
}
function atualizarGrafico() {
  let canvas = document.getElementById("grafico");

  if (!canvas) return;

  // GRAFICO-FIX: com a tela escondida não cria gráfico de
  // tamanho zero; ele nasce ao abrir a tela Gráfico.
  if (!telaGraficoVisivelGRAFICO(canvas)) return;

  let dadosGrafico = obterRankingParaGrafico();
  // VISUAL3 item 19: paleta do MMS (laranja, branco,
  // verde, cinza), sem arco-íris.
  // PIZZA-CORES: cores originais da pizza, de volta a pedido do Andre.
  // Legenda e fatias usam a mesma lista, na mesma ordem.
  let cores = [
  "#2563eb",
  "#dc2626",
  "#16a34a",
  "#facc15",
  "#9333ea",
  "#f97316",
  "#06b6d4",
  "#ec4899",
  "#84cc16",
  "#a855f7"
];

  let total = dadosGrafico.reduce(
    (soma, item) => soma + item.valor,
    0
  );

  // SEG-FIX + GRAFICO-FIX: sem dados ou sem Chart.js, mostra
  // aviso claro no cartão em vez de sumir em silêncio.
  const estadoPizza = estadoGraficoGRAFICO(
    dadosGrafico.length, total, typeof Chart !== "undefined"
  );
  if (estadoPizza !== "ok") {
    if (grafico) {
      grafico.destroy();
      grafico = null;
    }
    const legendaVazia = document.getElementById("legendaGrafico");
    if (legendaVazia) legendaVazia.innerHTML = "";
    if (estadoPizza === "sem-chart" && total > 0) {
      // GRAFICO-FIX2: sem Chart.js, barras com os mesmos
      // números (percentual para motorista, valor p/ admin).
      mostrarFallbackGraficoGRAFICO2(
        "graficoPizzaFallback", canvas,
        dadosGrafico.map(m => ({
          rotulo: m.nome,
          valor: m.valor,
          texto: usuarioEhAdmin()
            ? formatarMoeda(m.valor)
            : Math.round((m.valor / total) * 100) + "%"
        }))
      );
      esconderAvisoGraficoGRAFICO("graficoPizzaVazio");
    } else {
      esconderFallbackGraficoGRAFICO2("graficoPizzaFallback", canvas);
      mostrarAvisoGraficoGRAFICO(
        "graficoPizzaVazio",
        "Sem lançamentos nesta semana ainda. Lance seu dia para ver o gráfico aqui."
      );
    }
    return;
  }
  esconderFallbackGraficoGRAFICO2("graficoPizzaFallback", canvas);
  esconderAvisoGraficoGRAFICO("graficoPizzaVazio");

  let dadosPizza = usuarioEhAdmin()
    ? dadosGrafico.map(m => m.valor)
    : dadosGrafico.map(m =>
        total > 0 ? Math.round((m.valor / total) * 100) : 0
      );

  if (grafico) {
    grafico.destroy();
  }

  let pluginPizzaPremium = {
    id: "pizzaPremium",

    beforeDatasetDraw(chart) {
      let ctx = chart.ctx;

      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
      ctx.shadowBlur = 28;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 18;
    },

    afterDatasetDraw(chart) {
      let ctx = chart.ctx;

      ctx.restore();

      let meta = chart.getDatasetMeta(0);
      let dataset = chart.data.datasets[0];

      ctx.save();

      ctx.font = "600 18px system-ui, sans-serif"; // VISUAL3 item 19
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(0,0,0,0.9)";
      ctx.shadowBlur = 8;

      meta.data.forEach((slice, index) => {
        let valor = dataset.data[index];

        if (valor <= 0) return;

        let props = slice.getProps(
          ["x", "y", "startAngle", "endAngle", "outerRadius", "innerRadius"],
          true
        );

        let angulo =
          (props.startAngle + props.endAngle) / 2;

        let raio =
          props.outerRadius * 0.58;

        let x =
          props.x + Math.cos(angulo) * raio;

        let y =
          props.y + Math.sin(angulo) * raio;

        if (!usuarioEhAdmin()) {
          // PIZZA-CORES: percentual legivel em fatia clara e escura.
          const corFatia = String(dataset.backgroundColor[index] || "#000000");
          const r = parseInt(corFatia.slice(1, 3), 16);
          const g = parseInt(corFatia.slice(3, 5), 16);
          const b = parseInt(corFatia.slice(5, 7), 16);
          const luminancia = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          ctx.fillStyle = luminancia > 0.62 ? "#111111" : "#ffffff";
          ctx.shadowColor = luminancia > 0.62
            ? "rgba(255,255,255,0.65)" : "rgba(0,0,0,0.9)";
          ctx.fillText(
            valor + "%",
            x,
            y
          );
        }
      });

      ctx.restore();
    }
  };

  // GRAFICO-FIX: erro ao desenhar não derruba o resto da tela.
  try {
  grafico = new Chart(canvas.getContext("2d"), {
    type: "pie",

    data: {
      labels: dadosGrafico.map(m => m.nome),

      datasets: [{
        data: dadosPizza,
        // PIZZA-CORES: fatias nas cores originais, iguais a legenda.
        backgroundColor: cores,
        borderColor: "#0b0b0b",
        borderWidth: 3,
        hoverOffset: 26,
        offset: 12,
        radius: "94%"
      }]
    },

    options: {
      responsive: true,
      maintainAspectRatio: false,

      layout: {
        padding: {
          top: 18,
          bottom: 12,
          left: 8,
          right: 8
        }
      },

      plugins: {
        legend: {
          position: "bottom",
          labels: {
            color: "#e8e8e8",
            padding: 16,
            boxWidth: 14,
            boxHeight: 14,
            font: {
              size: 12,
              weight: "600"
            }
          }
        },

        tooltip: {
          callbacks: {
            label: function(context) {
              if (usuarioEhAdmin()) {
                return `${context.label}: ${formatarMoeda(context.raw)}`;
              }

              return `${context.label}: ${context.raw}%`;
            }
          }
        }
      }
    },

    plugins: [pluginPizzaPremium]
  });
  if (grafico && grafico.resize) grafico.resize();
  } catch (erroGraficoPizza) {
    console.warn("MMS-GRAFICO pizza não desenhou:", erroGraficoPizza);
    grafico = null;
    mostrarFallbackGraficoGRAFICO2(
      "graficoPizzaFallback", canvas,
      dadosGrafico.map(m => ({
        rotulo: m.nome,
        valor: m.valor,
        texto: usuarioEhAdmin()
          ? formatarMoeda(m.valor)
          : Math.round((m.valor / total) * 100) + "%"
      }))
    );
    esconderAvisoGraficoGRAFICO("graficoPizzaVazio");
  }
  let legenda =
  document.getElementById("legendaGrafico");

if (legenda) {

  legenda.innerHTML = "";

  dadosGrafico.forEach((item, index) => {

    let percentual =
      total > 0
        ? Math.round((item.valor / total) * 100)
        : 0;

    legenda.innerHTML += `
      <div class="item-legenda">
        <span
          class="cor-legenda"
          style="background:${cores[index % cores.length]}"
        ></span>

        <span>
          ${item.nome} - ${percentual}%
        </span>
      </div>
    `;
  });
}
}
// ENXUGAR: função morta atualizarInsightSemana removida (sem nenhum uso).

function atualizarGraficoLinha() {

  let canvas =
    document.getElementById("graficoLinha");

  if (!canvas) return;

  // GRAFICO-FIX: com a tela escondida não cria gráfico de
  // tamanho zero; ele nasce ao abrir a tela Gráfico.
  if (!telaGraficoVisivelGRAFICO(canvas)) return;


  // COMPARACAO-FIX3: a linha usa o detalhe dia a dia do
  // próprio motorista e os totais por dia ("dias") dos
  // outros, vindos do rankingPublico. Outro motorista sem
  // dias (documento antigo, ainda não remontado) não vira
  // linha inventada; sem nenhuma linha, estado vazio claro.
  let dadosGrafico =
    obterRankingParaGrafico().filter(motorista =>
      (Array.isArray(motorista.historico) &&
        motorista.historico.length > 0) ||
      diasPublicosCOMPARACAO(motorista.dias)
    );

  const vazioLinha =
    document.getElementById("graficoLinhaVazio");

  const estadoLinha = estadoGraficoGRAFICO(
    dadosGrafico.length,
    dadosGrafico.reduce((soma, m) => soma + Number(m.valor || 0), 0),
    typeof Chart !== "undefined"
  );
  if (estadoLinha !== "ok") {
    if (graficoLinha) {
      graficoLinha.destroy();
      graficoLinha = null;
    }
    if (estadoLinha === "sem-chart" && dadosGrafico.length) {
      // COMPARACAO-FIX3: sem Chart.js e com comparação,
      // barras com o total de cada motorista.
      if (dadosGrafico.length > 1) {
        mostrarFallbackGraficoGRAFICO2(
          "graficoLinhaFallback", canvas,
          dadosGrafico.map(motorista => ({
            rotulo: motorista.nome,
            valor: numeroSeguro(motorista.valor),
            texto: formatarMoeda(motorista.valor)
          }))
        );
        esconderAvisoGraficoGRAFICO("graficoLinhaVazio");
        return;
      }
      // GRAFICO-FIX2: sem Chart.js, barras por dia com os
      // valores do próprio motorista (Seg a Dom).
      const inicioFB = obterPeriodoSemanaGrafico().inicio;
      const porDiaFB = [0, 0, 0, 0, 0, 0, 0];
      (dadosGrafico[0].historico || []).forEach(item => {
        if (!item.data) return;
        const difFB = Math.floor(
          (new Date(item.data + "T00:00:00").getTime() -
            inicioFB.getTime()) / 86400000
        );
        if (difFB >= 0 && difFB <= 6) {
          porDiaFB[difFB] += Number(item.valor || 0);
        }
      });
      mostrarFallbackGraficoGRAFICO2(
        "graficoLinhaFallback", canvas,
        ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map(
          (dia, i) => ({
            rotulo: dia,
            valor: porDiaFB[i],
            texto: formatarMoeda(porDiaFB[i])
          })
        )
      );
      esconderAvisoGraficoGRAFICO("graficoLinhaVazio");
    } else {
      esconderFallbackGraficoGRAFICO2("graficoLinhaFallback", canvas);
      mostrarAvisoGraficoGRAFICO(
        "graficoLinhaVazio",
        "Sem lançamentos nesta semana ainda. Lance seu dia para ver sua evolução aqui."
      );
    }
    return;
  }

  esconderFallbackGraficoGRAFICO2("graficoLinhaFallback", canvas);
  if (vazioLinha) {
    vazioLinha.hidden = true;
    vazioLinha.innerText = "";
  }


  /*
    Segunda até domingo
  */
  const diasSemana = [
    "Seg",
    "Ter",
    "Qua",
    "Qui",
    "Sex",
    "Sáb",
    "Dom"
  ];


  /*
    Descobre o início da semana
    atualmente selecionada
  */
  let periodo =
    obterPeriodoSemanaGrafico();

  let inicioSemana =
    periodo.inicio;


  /*
    Cada motorista vira
    um dataset separado
  */
  let datasets =
    dadosGrafico.map((motorista, index) => {

      /*
        Valores feitos em cada dia
      */
      let valoresPorDia =
        [0, 0, 0, 0, 0, 0, 0];


      if (
        Array.isArray(motorista.historico) &&
        motorista.historico.length > 0
      ) {
        (motorista.historico || []).forEach(item => {

          if (!item.data) return;

          let data =
            new Date(
              item.data + "T00:00:00"
            );

          let diferencaDias =
            Math.floor(
              (
                data.getTime() -
                inicioSemana.getTime()
              ) /
              (1000 * 60 * 60 * 24)
            );

          if (
            diferencaDias >= 0 &&
            diferencaDias <= 6
          ) {
            valoresPorDia[diferencaDias] +=
              Number(item.valor || 0);
          }

        });
      } else {
        // COMPARACAO-FIX3: outro motorista entra pelos
        // totais por dia do documento público (seg a dom).
        const diasMotorista =
          diasPublicosCOMPARACAO(motorista.dias) ||
          [0, 0, 0, 0, 0, 0, 0];
        diasMotorista.forEach((valorDia, indiceDia) => {
          valoresPorDia[indiceDia] += numeroSeguro(valorDia);
        });
      }


      /*
        Transforma em acumulado.

        Ex:
        Seg 300
        Ter +400 = 700
        Qua +250 = 950
      */
      let acumulado = 0;

      let valoresAcumulados =
        valoresPorDia.map(valor => {

          acumulado += valor;

          return acumulado;

        });


      return {

        label: motorista.nome,

        data: valoresAcumulados,

        borderWidth: 3,

        tension: 0.35,

        fill: false,

        pointRadius: 4,

        pointHoverRadius: 7,

        /*
          Não precisamos definir cor manualmente.
          O Chart.js pode usar a paleta
          que configuraremos logo abaixo.
        */
      };

    });


  /*
    Paleta para diferenciar os motoristas
  */
  // VISUAL3 item 19 + COMPARACAO-FIX3: linhas na paleta do
  // MMS, uma cor por motorista e legenda com os nomes.
  const coresCorrida = [
    "#ff7a18",
    "#4ade80",
    "#f5f5f5",
    "#ffb347",
    "#a8a8a8",
    "#2f9e6e",
    "#ff9d5c",
    "#c9c9c9"
  ];


  datasets.forEach(
    (dataset, index) => {

      let cor =
        coresCorrida[
          index % coresCorrida.length
        ];

      dataset.borderColor = cor;

      dataset.backgroundColor = cor;

      dataset.pointBackgroundColor = cor;

      dataset.pointBorderColor = "#ffffff";

      dataset.pointBorderWidth = 2;

    }
  );


  if (graficoLinha) {
    graficoLinha.destroy();
  }


  // GRAFICO-FIX: erro ao desenhar não derruba o resto da tela.
  try {
  graficoLinha =
    new Chart(
      canvas.getContext("2d"),
      {

        type: "line",

        data: {

          labels: diasSemana,

          datasets

        },


        options: {

          responsive: true,

          maintainAspectRatio: false,


          interaction: {

            mode: "index",

            intersect: false

          },


          plugins: {

            legend: {

              position: "bottom",

              labels: {

                color: "#ffffff",

                padding: 14,

                boxWidth: 14,

                boxHeight: 14,

                font: {

                  size: 12,

                  weight: "600"

                }

              }

            },


            tooltip: {

              callbacks: {

                label: function(context) {

                  return (
                    `${context.dataset.label}: ` +
                    `${formatarMoeda(context.raw)}`
                  );

                }

              }

            }

          },


          scales: {

            x: {

              ticks: {
                color: "#c9c9c9"
              },

              grid: {
                color:
                  "rgba(255,255,255,0.08)"
              }

            },


            y: {

              beginAtZero: true,

              ticks: {

                color: "#c9c9c9",

                callback: function(valor) {

                  return (
                    "R$ " +
                    Number(valor)
                      .toLocaleString("pt-BR")
                  );

                }

              },

              grid: {

                color:
                  "rgba(255,255,255,0.08)"

              }

            }

          }

        }

      }
    );
  if (graficoLinha && graficoLinha.resize) graficoLinha.resize();
  } catch (erroGraficoLinha) {
    console.warn("MMS-GRAFICO linha não desenhou:", erroGraficoLinha);
    graficoLinha = null;
    // GRAFICO-FIX2: erro no Chart.js vira barras por dia.
    mostrarFallbackGraficoGRAFICO2(
      "graficoLinhaFallback", canvas,
      diasSemana.map((dia, i) => ({
        rotulo: dia,
        valor: datasets[0] ? datasets[0].data[i] : 0,
        texto: formatarMoeda(datasets[0] ? datasets[0].data[i] : 0)
      }))
    );
    esconderAvisoGraficoGRAFICO("graficoLinhaVazio");
  }

}

// TURNOS: formulário de turnos do lançamento. Cada linha é
// um turno (começou/terminou); botão adiciona outro e cada
// linha além da primeira pode ser removida. O resumo mostra
// o total trabalhado ao vivo, sem contar a pausa.
function desenharTurnosFormularioTURNOS(turnos) {
  const lista = document.getElementById("turnosDiaLista");
  if (!lista) return;
  const linhas = turnos && turnos.length ? turnos : [{ inicio: "", termino: "" }];
  // TURNOS-VISUAL: só o desenho da linha muda (cabeçalho com
  // remover discreto e horários lado a lado); classes, valores
  // e cliques continuam os mesmos.
  lista.innerHTML = linhas.map((turno, indice) => `
    <div class="turnos-linha">
      <div class="turnos-cabecalho">
        <span class="turnos-rotulo">Turno ${indice + 1}</span>
        ${linhas.length > 1
          ? `<button type="button" class="secundario turnos-remover"
               onclick="removerTurnoTURNOS(${indice})">Remover</button>`
          : ""}
      </div>
      <div class="turnos-horarios">
        <label class="turnos-campo"><span>Começou às</span>
          <input type="time" class="turno-inicio" value="${turno.inicio || ""}"
            oninput="atualizarResumoTurnosTURNOS()">
        </label>
        <label class="turnos-campo"><span>Terminou às</span>
          <input type="time" class="turno-termino" value="${turno.termino || ""}"
            oninput="atualizarResumoTurnosTURNOS()">
        </label>
      </div>
    </div>`).join("");
  atualizarResumoTurnosTURNOS();
}

function lerTurnosFormularioTURNOS() {
  const inicios = document.querySelectorAll(".turno-inicio");
  const terminos = document.querySelectorAll(".turno-termino");
  const turnos = [];
  inicios.forEach((campo, indice) => {
    turnos.push({
      inicio: campo.value || "",
      termino: (terminos[indice] && terminos[indice].value) || ""
    });
  });
  return turnos;
}

function adicionarTurnoTURNOS() {
  const atuais = lerTurnosFormularioTURNOS();
  atuais.push({ inicio: "", termino: "" });
  desenharTurnosFormularioTURNOS(atuais);
}

function removerTurnoTURNOS(indice) {
  const atuais = lerTurnosFormularioTURNOS();
  atuais.splice(indice, 1);
  desenharTurnosFormularioTURNOS(atuais);
}

function atualizarResumoTurnosTURNOS() {
  const resumo = document.getElementById("turnosDiaResumo");
  if (!resumo) return;
  const validacao = validarTurnosTURNOS(lerTurnosFormularioTURNOS());
  if (!validacao.ok) {
    resumo.textContent = validacao.erro;
  } else if (validacao.horas === null) {
    resumo.textContent =
      "Sem turno, o lançamento salva normal, só sem ganho por hora.";
  } else {
    resumo.textContent =
      `Total trabalhado: ${validacao.horas.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}h (pausa não conta)`;
  }
}

function limparCampos() {
  document.getElementById("valor").value = "";
  document.getElementById("corridas").value = "";
  // TURNOS: volta para um turno vazio.
  desenharTurnosFormularioTURNOS([]);
  let agora = new Date();

document.getElementById("data").value =
  `${agora.getFullYear()}-` +
  `${String(agora.getMonth() + 1).padStart(2, "0")}-` +
  `${String(agora.getDate()).padStart(2, "0")}`;

  let botaoSalvarCorrida =
    document.getElementById("botaoSalvarCorrida");

  if (botaoSalvarCorrida) {
    botaoSalvarCorrida.innerText =
      "Adicionar corrida";
  }
}

async function resetSemana() {
  if (!usuarioEhAdmin()) {
    alert("Apenas admin pode resetar os dados.");
    return;
  }

  let confirmar = confirm(
    "⚠️ Atenção: isso vai apagar TODAS as corridas do sistema. Deseja continuar?"
  );

  if (!confirmar) return;

  let texto = prompt(
    "Para confirmar, digite APAGAR em letras maiúsculas:"
  );

  if (texto !== "APAGAR") {
    alert("Reset cancelado.");
    return;
  }

  try {
    let documentos = await getDocs(collection(db, "corridas"));

    for (let documento of documentos.docs) {
      await deleteDoc(documento.ref);
    }

    ranking = [];
    corridasFirebase = [];

    atualizarTudo();

    alert("🔥 Corridas apagadas com segurança!");
  } catch (erro) {
    console.error(erro);
    alert("Erro ao apagar");
  }
}

async function excluirConta(id, email) {
  if (!confirm("Tem certeza que deseja excluir esta conta e todas as corridas dela?")) {
    return;
  }

  try {
    // SEG: admin apaga só as corridas daquela conta, com
    // consulta filtrada (não lê a coleção inteira).
    let corridasSnap = await getDocs(
      query(collection(db, "corridas"), where("email", "==", email))
    );

    for (let documento of corridasSnap.docs) {
      await deleteDoc(documento.ref);
    }

    // SEG: apaga também o documento público do ranking.
    try {
      await deleteDoc(doc(db, "rankingPublico", id));
    } catch (erroPublico) {
      console.warn("SEG: documento público não apagado:", erroPublico);
    }

    await deleteDoc(doc(db, "usuarios", id));

    alert("Conta excluída com sucesso!");

    atualizarAdmin();
    atualizarRankingMetas();
  } catch (erro) {
    console.error(erro);
    alert("Erro ao excluir conta");
  }
}
async function baixarBackup() {
  if (!usuarioEhAdmin()) {
    alert("Apenas admin pode baixar backup.");
    return;
  }

  try {
    let usuariosSnap = await getDocs(collection(db, "usuarios"));
    let corridasSnap = await getDocs(collection(db, "corridas"));

    let usuarios = [];
    let corridas = [];

    usuariosSnap.forEach(docSnap => {
      usuarios.push({
        id: docSnap.id,
        ...docSnap.data()
      });
    });

    corridasSnap.forEach(docSnap => {
      corridas.push({
        id: docSnap.id,
        ...docSnap.data()
      });
    });

    let backup = {
      app: "Desafio Semanal",
      tipo: "backup-completo",
      versao: "1.0",
      dataBackup: new Date().toISOString(),
      usuarios,
      corridas
    };

    let arquivo = new Blob(
      [JSON.stringify(backup, null, 2)],
      { type: "application/json" }
    );

    let url = URL.createObjectURL(arquivo);

    let link = document.createElement("a");
    link.href = url;
    link.download = `backup-desafio-${Date.now()}.json`;
    link.click();

    URL.revokeObjectURL(url);

    alert("✅ Backup baixado com sucesso!");
  } catch (erro) {
    console.error(erro);
    alert("Erro ao baixar backup.");
  }
}
function atualizarHistoricoMensalCards() {
  let totalAcumuladoResumo =
    document.getElementById("totalAcumuladoResumo");


  let melhorSemanaResumo =
    document.getElementById("melhorSemanaResumo");

  let melhorMesResumo =
    document.getElementById("melhorMesResumo");

  let totalMesesResumo =
    document.getElementById("totalMesesResumo");

  let graficoTotalAcumulado =
    document.getElementById("graficoTotalAcumulado");

  let graficoMelhorSemana =
    document.getElementById("graficoMelhorSemana");

  let graficoMelhorMes =
    document.getElementById("graficoMelhorMes");

  let totalUberHistorico =
    document.getElementById("totalUberHistorico");

  let total99Historico =
    document.getElementById("total99Historico");

  let totalParticularHistorico =
    document.getElementById("totalParticularHistorico");

  let porcentagemUberHistorico =
    document.getElementById("porcentagemUberHistorico");

  let porcentagem99Historico =
    document.getElementById("porcentagem99Historico");

  let porcentagemParticularHistorico =
    document.getElementById("porcentagemParticularHistorico");
if (!usuarioAtual) return;

  let nomesMeses = [
    "Janeiro", "Fevereiro", "Março", "Abril",
    "Maio", "Junho", "Julho", "Agosto",
    "Setembro", "Outubro", "Novembro", "Dezembro"
  ];

  let meses = {};
  let semanas = {};
  let totalAcumulado = 0;

  let hoje = new Date();
  let mesAtual = hoje.getMonth();
  let anoAtual = hoje.getFullYear();

  let totalUberMesHistorico = 0;
  let total99MesHistorico = 0;
  let totalParticularMesHistorico = 0;

  corridasFirebase.forEach(item => {
    let pertenceAoUsuario =
      item.uid === usuarioAtual.uid ||
      item.email === usuarioAtual.email;

    if (!pertenceAoUsuario) return;
    if (!item.data) return;

    let data =
      new Date(item.data + "T00:00:00");

    let valor =
      Number(item.valor || 0);

    let corridas =
      Number(item.corridas || 0);

    let chaveMes =
      `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, "0")}`;

    if (!meses[chaveMes]) {
      meses[chaveMes] = {
        total: 0,
        corridas: 0
      };
    }

    meses[chaveMes].total += valor;
    meses[chaveMes].corridas += corridas;
    totalAcumulado += valor;

   let origemItem =
  String(item.origem || "").trim();

let ehMesAtual =
  data.getMonth() === mesAtual &&
  data.getFullYear() === anoAtual;

if (ehMesAtual) {
  if (origemItem === "Uber") {
    totalUberMesHistorico += valor;
  }

  if (origemItem === "99") {
    total99MesHistorico += valor;
  }

  if (origemItem === "Particular") {
    totalParticularMesHistorico += valor;
  }
}

    let inicioSemana =
      obterInicioSemana(data);

    let chaveSemana =
      chaveDataLocal(inicioSemana);

    if (!semanas[chaveSemana]) {
      semanas[chaveSemana] = {
        total: 0,
        corridas: 0
      };
    }

    semanas[chaveSemana].total += valor;
    semanas[chaveSemana].corridas += corridas;
  });

  let lista =
    Object.entries(meses);

  lista.sort((a, b) =>
    b[0].localeCompare(a[0])
  );

  if (lista.length === 0) {
    if (melhorSemanaResumo)
      melhorSemanaResumo.innerText =
        formatarMoeda(0);

    if (melhorMesResumo)
      melhorMesResumo.innerText =
        formatarMoeda(0);

    if (totalMesesResumo)
      totalMesesResumo.innerText = 0;

    if (totalAcumuladoResumo)
      totalAcumuladoResumo.innerText =
        formatarMoeda(0);

    return;
  }

  let melhorMes =
    lista.reduce((maior, atual) => {
      return atual[1].total > maior[1].total
        ? atual
        : maior;
    }, lista[0]);

  let listaSemanas =
    Object.entries(semanas);

  let melhorSemana =
    listaSemanas.reduce((maior, atual) => {
      return atual[1].total > maior[1].total
        ? atual
        : maior;
    }, listaSemanas[0]);

  if (melhorMesResumo) {
    melhorMesResumo.innerText =
      formatarMoeda(melhorMes[1].total);
  }

  if (melhorSemanaResumo) {
    melhorSemanaResumo.innerText =
      formatarMoeda(melhorSemana[1].total);
  }

  if (totalMesesResumo) {
    totalMesesResumo.innerText =
      lista.length;
  }

  if (totalAcumuladoResumo) {
    totalAcumuladoResumo.innerText =
      formatarMoeda(totalAcumulado);
  }

  if (graficoTotalAcumulado) {
    graficoTotalAcumulado.innerText =
      formatarMoeda(totalAcumulado);
  }

  if (graficoMelhorSemana) {
    graficoMelhorSemana.innerText =
      formatarMoeda(melhorSemana[1].total);
  }

  if (graficoMelhorMes) {
    graficoMelhorMes.innerText =
      formatarMoeda(melhorMes[1].total);
  }

  let totalOrigemMesHistorico =
    totalUberMesHistorico +
    total99MesHistorico +
    totalParticularMesHistorico;


  let porcentagemUberMesHistorico =
    totalOrigemMesHistorico > 0
      ? Math.round((totalUberMesHistorico / totalOrigemMesHistorico) * 100)
      : 0;

  let porcentagem99MesHistorico =
    totalOrigemMesHistorico > 0
      ? Math.round((total99MesHistorico / totalOrigemMesHistorico) * 100)
      : 0;

  let porcentagemParticularMesHistorico =
    totalOrigemMesHistorico > 0
      ? Math.round((totalParticularMesHistorico / totalOrigemMesHistorico) * 100)
      : 0;

  if (totalUberHistorico) {
    totalUberHistorico.innerText =
      formatarMoeda(totalUberMesHistorico);
  }

  if (total99Historico) {
    total99Historico.innerText =
      formatarMoeda(total99MesHistorico);
  }

  if (totalParticularHistorico) {
    totalParticularHistorico.innerText =
      formatarMoeda(totalParticularMesHistorico);
  }

  if (porcentagemUberHistorico) {
    porcentagemUberHistorico.innerText =
      `${porcentagemUberMesHistorico}% do total`;
  }

  if (porcentagem99Historico) {
    porcentagem99Historico.innerText =
      `${porcentagem99MesHistorico}% do total`;
  }

  if (porcentagemParticularHistorico) {
    porcentagemParticularHistorico.innerText =
      `${porcentagemParticularMesHistorico}% do total`;
  }

}


function obterInicioSemana(dataBase) {
  let data = new Date(dataBase);
  let diaSemana = data.getDay();

  let diferenca = diaSemana === 0 ? -6 : 1 - diaSemana;

  data.setDate(data.getDate() + diferenca);
  data.setHours(0, 0, 0, 0);

  return data;
}
function formatarDataCurtaGrafico(data) {

  return data.toLocaleDateString(
    "pt-BR",
    {
      day: "2-digit",
      month: "2-digit"
    }
  );

}


function obterPeriodoSemanaGrafico() {

  let hoje = new Date();

  let inicio =
    obterInicioSemana(hoje);

  inicio.setDate(
    inicio.getDate() +
    (offsetSemanaGrafico * 7)
  );

  inicio.setHours(0, 0, 0, 0);


  let fim =
    new Date(inicio);

  fim.setDate(
    inicio.getDate() + 6
  );

  fim.setHours(
    23,
    59,
    59,
    999
  );


  return {
    inicio,
    fim
  };

}
async function carregarSemanaGrafico() {

  if (!usuarioAtual) return;


  let periodo =
    obterPeriodoSemanaGrafico();

  let inicio =
    periodo.inicio;

  let fim =
    periodo.fim;


  /*
    Atualiza o texto no topo
  */

  let periodoEl =
    document.getElementById(
      "periodoSemanaGrafico"
    );

  let tipoEl =
    document.getElementById(
      "tipoSemanaGrafico"
    );

  let btnProxima =
    document.getElementById(
      "btnProximaSemanaGrafico"
    );


  if (periodoEl) {

    periodoEl.innerText =
      `${formatarDataCurtaGrafico(inicio)} — ${formatarDataCurtaGrafico(fim)}`;

  }


  if (tipoEl) {

    if (offsetSemanaGrafico === 0) {

      tipoEl.innerText =
        "ESTA SEMANA";

    } else if (offsetSemanaGrafico === -1) {

      tipoEl.innerText =
        "SEMANA PASSADA";

    } else {

      tipoEl.innerText =
        `${Math.abs(offsetSemanaGrafico)} SEMANAS ATRÁS`;

    }

  }


  /*
    Não deixa avançar além
    da semana atual.
  */

  if (btnProxima) {

    btnProxima.disabled =
      offsetSemanaGrafico >= 0;

  }


  // COMPARACAO-FIX: gráfico usa só as próprias corridas da
  // semana selecionada; o resultado/comparação daquela semana
  // vem dos documentos públicos de TODOS os motoristas
  // (geral), com o grupo como seção separada quando existe.
  // Antes, sem grupo, lia só o próprio documento e os outros
  // motoristas sumiam da comparação.
  corridasGraficoSemana =
    corridasFirebase.filter(item => {
      if (!item.data) return false;
      let dataCorrida = new Date(item.data + "T00:00:00");
      return dataCorrida >= inicio && dataCorrida <= fim;
    });

  const chaveSemanaGrafico = chaveDataLocal(inicio);
  comparacaoGraficoCOMPARACAO = comparacaoSemanaCOMPARACAO(
    rankingPublicoDocs, chaveSemanaGrafico,
    (dadosUsuario && dadosUsuario.grupoId) || "",
    usuarioAtual.uid
  );
  rankingGraficoSemana = comparacaoGraficoCOMPARACAO.geral;

  // SEG-FIX: resultado da semana mostra o próprio motorista
  // mesmo sem rankingPublico (regras novas pendentes).
  rankingGraficoSemana = mesclarRankingGraficoSEG(
    rankingGraficoSemana,
    entradaPropriaGraficoSEG(
      corridasGraficoSemana,
      usuarioAtual.uid,
      (dadosUsuario && dadosUsuario.nomeExibicao) ||
        (usuarioAtual.email ? usuarioAtual.email.split("@")[0] : "Motorista")
    )
  );

  semanaGraficoCarregada = true;


  /*
    Atualiza somente elementos
    da tela Gráficos.
  */

  // GRAFICO-FIX: textos primeiro e cada bloco isolado, para
  // um erro num gráfico nunca apagar insight, comparativo,
  // resultado e mini-cartões. Gráficos por último, depois que
  // a tela já pintou (largura real, fora do deslize).
  [
    atualizarInsightSemanaGrafico,
    atualizarResumoSemanaGrafico,
    atualizarResultadoSemanaGrafico,
    atualizarComparativoSemanaGrafico
  ].forEach(blocoGrafico => {
    try { blocoGrafico(); }
    catch (erroBlocoGrafico) {
      console.warn("GRAFICO-FIX: bloco da tela Gráfico falhou:", erroBlocoGrafico);
    }
  });

  const desenharGraficosGRAFICO = () => {
    [atualizarGrafico, atualizarGraficoLinha].forEach(blocoGrafico => {
      try { blocoGrafico(); }
      catch (erroBlocoGrafico) {
        console.warn("GRAFICO-FIX: gráfico falhou:", erroBlocoGrafico);
      }
    });
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() =>
      requestAnimationFrame(desenharGraficosGRAFICO)
    );
  } else {
    desenharGraficosGRAFICO();
  }

}




// ENXUGAR: função morta atualizarComparativoSemanal removida (sem nenhum uso).


// LIMPEZA1 (29/12/2026): pesquisarSemanaHistorico removida, sem nenhuma chamada.
function atualizarMetaInteligente() {

  let valorEl =
    document.getElementById("metaInteligenteValor");

  let textoEl =
    document.getElementById("metaInteligenteTexto");

  if (!valorEl || !textoEl || !usuarioAtual) return;

  let hoje = new Date();
  let limite = new Date();

  limite.setDate(hoje.getDate() - 30);

  let totalGanhos30Dias = 0;
  let totalGastos30Dias = 0;

  corridasFirebase.forEach(item => {

    if (!item.data) return;

    if (
      item.uid !== usuarioAtual.uid &&
      item.email !== usuarioAtual.email
    ) return;

    let dataCorrida =
      new Date(item.data + "T00:00:00");

    if (
      dataCorrida >= limite &&
      dataCorrida <= hoje
    ) {
      totalGanhos30Dias += Number(item.valor || 0);
    }

  });

  gastosFirebase.forEach(item => {

    if (!item.data) return;

    if (
      item.uid !== usuarioAtual.uid &&
      item.email !== usuarioAtual.email
    ) return;

    let dataGasto =
      new Date(item.data + "T00:00:00");

    if (
      dataGasto >= limite &&
      dataGasto <= hoje
    ) {
      totalGastos30Dias += Number(item.valor || 0);
    }

  });

  let mediaDiariaGanhos =
    totalGanhos30Dias / 30;

  // G3: gastos também divididos por 30 dias, igual aos ganhos
  // (antes dividia só pelos dias com gasto, inflando a média).
  let mediaDiariaGastos =
    totalGastos30Dias / 30;

  let mediaSemanalGanhos =
    mediaDiariaGanhos * 7;

  let mediaSemanalGastos =
    mediaDiariaGastos * 7;
   

  // MAT6 item 1 (decisão do Andre, 01/01/2027): meta é
  // FATURAMENTO semanal desejado, não sobra. A sugestão
  // parte do faturamento médio semanal dos últimos 30
  // dias: conservadora = média, recomendada +10%,
  // desafio +20%. Gastos NÃO entram na conta da meta
  // (antes a sugestão somava gastos e a meta real somava
  // de novo, contando duas vezes). Exemplo da conferida:
  // faturamento médio R$ 1.400/semana -> conservadora
  // R$ 1.400, recomendada R$ 1.540, desafio R$ 1.680.
  let faturamentoSemanalMedio =
    Math.max(0, mediaSemanalGanhos);

  let sobraSemanalMedia =
    Math.max(0, mediaSemanalGanhos - mediaSemanalGastos);

  let metaConservadora = faturamentoSemanalMedio;

  let metaRecomendada = faturamentoSemanalMedio * 1.10;

  let metaDesafio = faturamentoSemanalMedio * 1.20;

  metaConservadoraAtual =
    Math.round(metaConservadora);

  metaRecomendadaAtual =
    Math.round(metaRecomendada);

  metaDesafioAtual =
    Math.round(metaDesafio);

  valorEl.innerText =
    "Escolha sua meta de faturamento:";

  // MAT6 item 1: texto deixa claro que a meta é faturamento
  // e que os gastos não são somados por cima dela.
  textoEl.innerHTML =
  `Meta é o faturamento que você quer fazer na semana, pela sua média dos últimos 30 dias. Os gastos não são somados por cima da meta.`;

let gastosInfo =
  document.getElementById("metaGastosConsiderados");

if (gastosInfo) {
  gastosInfo.innerText =
    `💸 Seu faturamento médio semanal: ${formatarMoeda(faturamentoSemanalMedio)} (gastos médios de ${formatarMoeda(mediaSemanalGastos)} por semana ficam fora da meta; sobra média de ${formatarMoeda(sobraSemanalMedia)})`;
}

  let metaConservadoraCard =
    document.getElementById("metaConservadoraCard");

  let metaRecomendadaCard =
    document.getElementById("metaRecomendadaCard");

  let metaDesafioCard =
    document.getElementById("metaDesafioCard");

  if (metaConservadoraCard) {
    metaConservadoraCard.innerText =
      formatarMoeda(metaConservadora);
  }

  if (metaRecomendadaCard) {
    metaRecomendadaCard.innerText =
      formatarMoeda(metaRecomendada);
  }

  if (metaDesafioCard) {
    metaDesafioCard.innerText =
      formatarMoeda(metaDesafio);
  }
}

function usarMetaRecomendada() {

  if (!metaRecomendadaAtual) {
    alert("Nenhuma meta recomendada disponível.");
    return;
  }

  let campoMeta =
    document.getElementById("metaSemanal");

  if (campoMeta) {
    campoMeta.value =
      metaRecomendadaAtual;
  }

  alert("🎯 Meta recomendada aplicada!");
}
function usarMetaConservadora() {

  if (!metaConservadoraAtual) {
    alert("Nenhuma meta conservadora disponível.");
    return;
  }

  let campoMeta =
    document.getElementById("metaSemanal");

  if (campoMeta) {
    campoMeta.value =
      metaConservadoraAtual;
  }

  alert("🟢 Meta conservadora aplicada!");
}
function usarMetaDesafio() {

  if (!metaDesafioAtual) {
    alert("Nenhuma meta desafio disponível.");
    return;
  }

  let campoMeta =
    document.getElementById("metaSemanal");

  if (campoMeta) {
    campoMeta.value =
      metaDesafioAtual;
  }

  alert("🔴 Meta desafio aplicada!");
}

/* =====================================================
   GRUPOS (etapas 1 a 4, 26/12/2026): grupo refeito sem
   depender de admin global. A lista de membros do grupo é
   a verdade; a ficha do motorista se sincroniza sozinha ao
   abrir o app. Convite por código/link entra direto.
   Público aparece no Explorar; fechado só por convite.
   Nada de e-mail de outro motorista no grupo: só uid, nome
   de exibição e papel. Comparação geral, ranking público,
   linha e pizza com cores originais ficam como estavam.
   ===================================================== */

// GRUPOS: estado leve para selo no botão Grupo e aviso na
// Home, sem reler o Firebase a cada redesenho.
let estadoGrupoGRUPOS = {
  grupoId: "",
  grupoNome: "",
  papel: "",
  solicitacoesPendentes: 0,
  aguardandoGrupoNome: "",
  conviteCodigo: "",
  conviteGrupoNome: ""
};
let grupoAtualGRUPOS = null;
let carregandoGrupoGRUPOS = false;

// GRUPOS: código aceita com/sem hífen, maiúscula/minúscula
// e espaço sobrando. Formato válido: MMS-XXXXX.
function normalizarCodigoGrupoGRUPOS(codigo) {
  const limpo = String(codigo || "")
    .trim().toUpperCase().replace(/[\s-]/g, "");
  const corpo = limpo.startsWith("MMS") ? limpo.slice(3) : limpo;
  if (!/^[A-Z0-9]{5}$/.test(corpo)) return "";
  return "MMS-" + corpo;
}

function gerarCodigoGrupo() {
  const caracteres = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let codigo = "MMS-";
  for (let i = 0; i < 5; i++) {
    codigo += caracteres.charAt(
      Math.floor(Math.random() * caracteres.length)
    );
  }
  return codigo;
}

// GRUPOS: busca sem acento e sem diferenciar caixa.
function normalizarTextoBuscaGRUPOS(texto) {
  return String(texto || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().trim();
}

// GRUPOS item 9: todo texto de usuário escapado na tela.
function escaparHtmlGRUPOS(texto) {
  return String(texto ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function nomeExibicaoGRUPOS() {
  if (dadosUsuario && dadosUsuario.nomeExibicao) {
    return String(dadosUsuario.nomeExibicao).slice(0, 60);
  }
  if (usuarioAtual && usuarioAtual.email) {
    return usuarioAtual.email.split("@")[0].slice(0, 60);
  }
  return "Motorista";
}

// GRUPOS item 8: membro/solicitante guardado só com uid,
// nome e papel. E-mail antigo é descartado aqui; o nome vem
// do cadastro conhecido ou vira "Motorista", nunca o e-mail.
function limparPessoaGrupoGRUPOS(pessoa, nomesPorUid, papelPadrao) {
  if (!pessoa || !pessoa.uid) return null;
  const uid = String(pessoa.uid);
  const nome = String(
    pessoa.nome ||
    (nomesPorUid && nomesPorUid[uid]) ||
    "Motorista"
  ).slice(0, 60);
  const papel = pessoa.papel === "dono" ? "dono" : (papelPadrao || "membro");
  return { uid, nome, papel };
}

// GRUPOS itens 2, 8 e 11: documento do grupo sempre
// completo (solicitacoes nasce []), sem e-mails, com listas
// de uids para as regras e público/fechado de verdade.
// Grupo antigo (sem campo publico) era explorável, então
// nasce público na migração; o dono pode fechar depois.
function normalizarGrupoGRUPOS(grupo, nomesPorUid) {
  const origem = grupo && typeof grupo === "object" ? grupo : {};
  const vistos = new Set();
  const membros = [];
  for (const bruto of Array.isArray(origem.membros) ? origem.membros : []) {
    const membro = limparPessoaGrupoGRUPOS(bruto, nomesPorUid, "membro");
    if (!membro || vistos.has(membro.uid)) continue;
    vistos.add(membro.uid);
    membros.push(membro);
  }
  const donoUid = String(origem.donoUid || "");
  if (donoUid && !vistos.has(donoUid)) {
    membros.unshift({
      uid: donoUid,
      nome: String(
        origem.donoNome ||
        (nomesPorUid && nomesPorUid[donoUid]) ||
        "Motorista"
      ).slice(0, 60),
      papel: "dono"
    });
    vistos.add(donoUid);
  }
  for (const membro of membros) {
    membro.papel = membro.uid === donoUid ? "dono" : "membro";
  }
  const solicitacoes = [];
  const solicitantes = new Set();
  for (const bruto of Array.isArray(origem.solicitacoes) ? origem.solicitacoes : []) {
    if (!bruto || !bruto.uid) continue;
    const uid = String(bruto.uid);
    if (vistos.has(uid) || solicitantes.has(uid)) continue;
    solicitantes.add(uid);
    solicitacoes.push({
      uid,
      nome: String(
        bruto.nome ||
        (nomesPorUid && nomesPorUid[uid]) ||
        "Motorista"
      ).slice(0, 60),
      status: "pendente",
      criadoEm: bruto.criadoEm || null
    });
  }
  const publico = typeof origem.publico === "boolean"
    ? origem.publico
    : true;
  const normalizado = {
    nome: String(origem.nome || "Grupo MMS").slice(0, 60),
    cidade: String(origem.cidade || "").slice(0, 60),
    publico,
    privado: !publico,
    codigoConvite: normalizarCodigoGrupoGRUPOS(origem.codigoConvite) ||
      String(origem.codigoConvite || ""),
    donoUid,
    donoNome: String(
      origem.donoNome ||
      (nomesPorUid && nomesPorUid[donoUid]) ||
      (membros.find(m => m.uid === donoUid) || {}).nome ||
      "Motorista"
    ).slice(0, 60),
    membros,
    membrosUids: membros.map(m => m.uid),
    solicitacoes,
    solicitacoesUids: solicitacoes.map(s => s.uid),
    desafioSemana: origem.desafioSemana || null,
    historicoDesafios: Array.isArray(origem.historicoDesafios)
      ? origem.historicoDesafios.slice(-12)
      : []
  };
  // GRUPOS: textos antigos do desafio sobrevivem até o dono
  // salvar o desafio novo; nada some sem ele mandar.
  if (origem.desafioTitulo) {
    normalizado.desafioTitulo = String(origem.desafioTitulo).slice(0, 120);
  }
  if (origem.campeonatoDescricao) {
    normalizado.campeonatoDescricao =
      String(origem.campeonatoDescricao).slice(0, 200);
  }
  if (origem.premiacao) {
    normalizado.premiacao = String(origem.premiacao).slice(0, 120);
  }
  if (origem.ultimoConviteUsado) {
    normalizado.ultimoConviteUsado = String(origem.ultimoConviteUsado);
  }
  return normalizado;
}

// GRUPOS item 17: cartão público mínimo do Explorar. Só
// grupo público tem cartão; fechado não aparece.
function cartaoPublicoGrupoGRUPOS(grupoId, grupo) {
  const g = normalizarGrupoGRUPOS(grupo);
  if (!g.publico) return null;
  return {
    grupoId: String(grupoId || ""),
    nome: g.nome,
    cidade: g.cidade,
    donoUid: g.donoUid,
    donoNome: g.donoNome,
    quantidadeMembros: g.membros.length,
    publico: true
  };
}

// GRUPOS itens 12 e 17: Explorar só público, busca por
// nome/cidade parcial sem acento. Grupo próprio sai da
// lista; quem já tem grupo vê aviso em vez de solicitar.
function filtrarExplorarGRUPOS(cartoes, busca, grupoIdProprio) {
  const termo = normalizarTextoBuscaGRUPOS(busca);
  return (Array.isArray(cartoes) ? cartoes : [])
    .filter(cartao => cartao && cartao.publico !== false)
    .filter(cartao => String(cartao.grupoId || "") !== String(grupoIdProprio || ""))
    .filter(cartao => {
      if (!termo) return true;
      return normalizarTextoBuscaGRUPOS(
        (cartao.nome || "") + " " + (cartao.cidade || "")
      ).includes(termo);
    })
    .sort((a, b) =>
      normalizarTextoBuscaGRUPOS(a.nome)
        .localeCompare(normalizarTextoBuscaGRUPOS(b.nome))
    );
}

// GRUPOS: transições puras (testáveis sem Firebase). Cada
// uma devolve { ok, erro, grupo } sem tocar no original.
function clonarGrupoGRUPOS(grupo) {
  return normalizarGrupoGRUPOS(
    JSON.parse(JSON.stringify(grupo || {}))
  );
}

function aplicarSolicitacaoGRUPOS(grupo, solicitante, jaTemGrupo) {
  const g = clonarGrupoGRUPOS(grupo);
  if (!solicitante || !solicitante.uid) {
    return { ok: false, erro: "Faça login primeiro.", grupo: g };
  }
  if (jaTemGrupo) {
    return {
      ok: false,
      erro: "Você já está em um grupo. Para trocar, saia dele primeiro.",
      grupo: g
    };
  }
  if (!g.publico) {
    return {
      ok: false,
      erro: "Este grupo é fechado. Entre com o código de convite.",
      grupo: g
    };
  }
  if (g.membrosUids.includes(String(solicitante.uid))) {
    return { ok: false, erro: "Você já participa deste grupo.", grupo: g };
  }
  if (g.solicitacoesUids.includes(String(solicitante.uid))) {
    return { ok: false, erro: "Você já solicitou entrada.", grupo: g };
  }
  g.solicitacoes.push({
    uid: String(solicitante.uid),
    nome: String(solicitante.nome || "Motorista").slice(0, 60),
    status: "pendente",
    criadoEm: solicitante.criadoEm || null
  });
  g.solicitacoesUids = g.solicitacoes.map(s => s.uid);
  return { ok: true, erro: "", grupo: g };
}

function aplicarAceiteGRUPOS(grupo, uidSolicitante) {
  const g = clonarGrupoGRUPOS(grupo);
  const uid = String(uidSolicitante || "");
  const solicitacao = g.solicitacoes.find(s => s.uid === uid);
  if (!solicitacao) {
    return { ok: false, erro: "Solicitação não encontrada.", grupo: g };
  }
  if (!g.membrosUids.includes(uid)) {
    g.membros.push({ uid, nome: solicitacao.nome, papel: "membro" });
    g.membrosUids = g.membros.map(m => m.uid);
  }
  g.solicitacoes = g.solicitacoes.filter(s => s.uid !== uid);
  g.solicitacoesUids = g.solicitacoes.map(s => s.uid);
  return { ok: true, erro: "", grupo: g };
}


// ADICIONAR-GRUPO (28/12/2026, aprovado por Andre): dono do
// grupo ou admin adiciona direto qualquer motorista já
// aprovado no MMS, sem código nem solicitação. Um grupo
// por vez continua valendo: quem já está em outro grupo
// não é puxado. Transição pura, testável sem Firebase.
function aplicarAdicaoDiretaGRUPOS(
  grupo, pessoa, uidAtuante, ehAdmin, jaEmOutroGrupo
) {
  const g = clonarGrupoGRUPOS(grupo);
  if (g.donoUid !== String(uidAtuante || "") && !ehAdmin) {
    return {
      ok: false,
      erro: "Só o dono do grupo ou o admin pode adicionar motorista.",
      grupo: g
    };
  }
  if (!pessoa || !pessoa.uid) {
    return { ok: false, erro: "Motorista não encontrado.", grupo: g };
  }
  const uid = String(pessoa.uid);
  if (g.membrosUids.includes(uid)) {
    return { ok: false, erro: "Ele já está neste grupo.", grupo: g };
  }
  if (jaEmOutroGrupo) {
    return {
      ok: false,
      erro: "Ele já está em outro grupo. Precisa sair dele primeiro.",
      grupo: g
    };
  }
  g.membros.push({
    uid,
    nome: String(pessoa.nome || "Motorista").slice(0, 60),
    papel: "membro"
  });
  g.membrosUids = g.membros.map(m => m.uid);
  g.solicitacoes = g.solicitacoes.filter(s => s.uid !== uid);
  g.solicitacoesUids = g.solicitacoes.map(s => s.uid);
  return { ok: true, erro: "", grupo: g };
}

// ADICIONAR-GRUPO: lista da tela a partir do rankingPublico
// (só nome de exibição e total da semana, nunca e-mail).
// Estado de cada um: livre, solicitou (pediu para entrar),
// membro (já está no grupo) ou outro-grupo (bloqueado).
function listaAdicionarGrupoGRUPOS(
  docsPublicos, grupo, grupoIdDestino, chaveSemana, busca
) {
  const g = normalizarGrupoGRUPOS(grupo);
  const termo = normalizarTextoBuscaGRUPOS(busca);
  const vistos = new Set();
  const ordem = { livre: 0, solicitou: 0, membro: 1, "outro-grupo": 2 };
  const lista = [];
  for (const docPublico of Array.isArray(docsPublicos) ? docsPublicos : []) {
    if (!docPublico) continue;
    const uid = String(docPublico.uid || docPublico.id || "");
    if (!uid || vistos.has(uid)) continue;
    vistos.add(uid);
    const nome = String(docPublico.nomeExibicao || "Motorista").slice(0, 60);
    if (termo && !normalizarTextoBuscaGRUPOS(nome).includes(termo)) {
      continue;
    }
    const semana = (docPublico.semanas || {})[chaveSemana];
    const valor = semana
      ? numeroSeguro(semana.total)
      : docPublico.semanaAtual === chaveSemana
        ? numeroSeguro(docPublico.totalSemana)
        : 0;
    const corridas = semana
      ? Math.max(0, Math.round(numeroSeguro(semana.corridas)))
      : docPublico.semanaAtual === chaveSemana
        ? Math.max(0, Math.round(numeroSeguro(docPublico.corridasSemana)))
        : 0;
    const grupoAtualPessoa = String(docPublico.grupoId || "");
    const estado = g.membrosUids.includes(uid)
      ? "membro"
      : grupoAtualPessoa && grupoAtualPessoa !== String(grupoIdDestino || "")
        ? "outro-grupo"
        : g.solicitacoesUids.includes(uid)
          ? "solicitou"
          : "livre";
    lista.push({ uid, nome, valor, corridas, estado });
  }
  lista.sort((a, b) =>
    ordem[a.estado] - ordem[b.estado] ||
    b.valor - a.valor ||
    a.nome.localeCompare(b.nome)
  );
  return lista;
}

function aplicarRecusaGRUPOS(grupo, uidSolicitante) {
  const g = clonarGrupoGRUPOS(grupo);
  const uid = String(uidSolicitante || "");
  if (!g.solicitacoesUids.includes(uid)) {
    return { ok: false, erro: "Solicitação não encontrada.", grupo: g };
  }
  g.solicitacoes = g.solicitacoes.filter(s => s.uid !== uid);
  g.solicitacoesUids = g.solicitacoes.map(s => s.uid);
  return { ok: true, erro: "", grupo: g };
}

function aplicarCancelamentoGRUPOS(grupo, uid) {
  return aplicarRecusaGRUPOS(grupo, uid);
}

// GRUPOS item 12: quem tem o código foi convidado e entra
// direto, respeitando um grupo por vez.
function aplicarEntradaConviteGRUPOS(grupo, pessoa, codigo, jaTemGrupo) {
  const g = clonarGrupoGRUPOS(grupo);
  if (!pessoa || !pessoa.uid) {
    return { ok: false, erro: "Faça login primeiro.", grupo: g };
  }
  if (jaTemGrupo) {
    return {
      ok: false,
      erro: "Você já está em um grupo. Para trocar, saia dele primeiro.",
      grupo: g
    };
  }
  if (
    !normalizarCodigoGrupoGRUPOS(codigo) ||
    normalizarCodigoGrupoGRUPOS(codigo) !==
      normalizarCodigoGrupoGRUPOS(g.codigoConvite)
  ) {
    return { ok: false, erro: "Código de convite inválido.", grupo: g };
  }
  if (g.membrosUids.includes(String(pessoa.uid))) {
    return { ok: false, erro: "Você já participa deste grupo.", grupo: g };
  }
  g.membros.push({
    uid: String(pessoa.uid),
    nome: String(pessoa.nome || "Motorista").slice(0, 60),
    papel: "membro"
  });
  g.membrosUids = g.membros.map(m => m.uid);
  g.solicitacoes = g.solicitacoes.filter(
    s => s.uid !== String(pessoa.uid)
  );
  g.solicitacoesUids = g.solicitacoes.map(s => s.uid);
  g.ultimoConviteUsado = normalizarCodigoGrupoGRUPOS(codigo);
  return { ok: true, erro: "", grupo: g };
}

function aplicarSaidaGRUPOS(grupo, uid) {
  const g = clonarGrupoGRUPOS(grupo);
  const id = String(uid || "");
  if (!g.membrosUids.includes(id)) {
    return { ok: false, erro: "Você não está neste grupo.", grupo: g };
  }
  if (g.donoUid === id && g.membros.length > 1) {
    return {
      ok: false,
      erro: "Você é o dono. Passe a liderança ou remova os membros antes de sair.",
      grupo: g
    };
  }
  g.membros = g.membros.filter(m => m.uid !== id);
  g.membrosUids = g.membros.map(m => m.uid);
  return { ok: true, erro: "", grupo: g, apagarGrupo: g.membros.length === 0 };
}

function aplicarRemocaoGRUPOS(grupo, uidAlvo, uidDono) {
  const g = clonarGrupoGRUPOS(grupo);
  if (g.donoUid !== String(uidDono || "")) {
    return { ok: false, erro: "Só o dono pode remover membro.", grupo: g };
  }
  if (String(uidAlvo || "") === g.donoUid) {
    return { ok: false, erro: "O dono não se remove. Passe a liderança antes.", grupo: g };
  }
  if (!g.membrosUids.includes(String(uidAlvo || ""))) {
    return { ok: false, erro: "Membro não encontrado.", grupo: g };
  }
  g.membros = g.membros.filter(m => m.uid !== String(uidAlvo));
  g.membrosUids = g.membros.map(m => m.uid);
  return { ok: true, erro: "", grupo: g };
}

function aplicarTransferenciaGRUPOS(grupo, uidNovoDono, uidDonoAtual) {
  const g = clonarGrupoGRUPOS(grupo);
  if (g.donoUid !== String(uidDonoAtual || "")) {
    return { ok: false, erro: "Só o dono pode passar a liderança.", grupo: g };
  }
  const novo = g.membros.find(m => m.uid === String(uidNovoDono || ""));
  if (!novo) {
    return { ok: false, erro: "Novo dono precisa ser membro do grupo.", grupo: g };
  }
  g.donoUid = novo.uid;
  g.donoNome = novo.nome;
  for (const membro of g.membros) {
    membro.papel = membro.uid === g.donoUid ? "dono" : "membro";
  }
  return { ok: true, erro: "", grupo: g };
}

// GRUPOS item 16: ranking da semana da turma, com quem
// ainda não lançou aparecendo zerado (nunca some da lista).
function rankingGrupoGRUPOS(docsPublicos, membros, chaveSemana, uidProprio) {
  const porUid = {};
  for (const docPublico of Array.isArray(docsPublicos) ? docsPublicos : []) {
    if (!docPublico) continue;
    const uid = String(docPublico.uid || docPublico.id || "");
    if (uid) porUid[uid] = docPublico;
  }
  const lista = (Array.isArray(membros) ? membros : [])
    .filter(membro => membro && membro.uid)
    .map(membro => {
      const docPublico = porUid[String(membro.uid)];
      const semana = docPublico
        ? (docPublico.semanas || {})[chaveSemana]
        : null;
      return {
        uid: String(membro.uid),
        nome: (docPublico && docPublico.nomeExibicao) ||
          membro.nome || "Motorista",
        papel: membro.papel || "membro",
        valor: semana ? numeroSeguro(semana.total) : 0,
        corridas: semana
          ? Math.max(0, Math.round(numeroSeguro(semana.corridas)))
          : 0,
        meta: docPublico ? numeroSeguro(docPublico.metaSemanal) : 0,
        lancou: Boolean(semana && numeroSeguro(semana.total) > 0),
        souEu: String(membro.uid) === String(uidProprio || "")
      };
    });
  lista.sort((a, b) =>
    b.valor - a.valor || b.corridas - a.corridas ||
    a.nome.localeCompare(b.nome)
  );
  const primeiro = lista.length ? lista[0].valor : 0;
  lista.forEach((item, indice) => {
    item.posicao = indice + 1;
    item.faltaParaPrimeiro = item.posicao === 1
      ? 0
      : Math.max(0, primeiro - item.valor);
  });
  return lista;
}

// LIMPEZA1 (29/12/2026): semanaAnteriorGRUPOS removida, sem nenhuma chamada.
// GRUPOS itens 19 e 20: modelos de desafio usando só o que
// o ranking público já tem (total, corridas e meta).
const MODELOS_DESAFIO_GRUPOS = {
  maiorTotal: "Maior total da semana",
  maisCorridas: "Mais corridas na semana",
  metaValor: "Bater a meta de valor",
  metaPropria: "Todos baterem a própria meta"
};

function pontuacaoDesafioGRUPOS(modelo, item, meta) {
  if (modelo === "maisCorridas") return numeroSeguro(item.corridas);
  if (modelo === "metaValor") {
    return meta > 0 ? Math.min(100, (numeroSeguro(item.valor) / meta) * 100) : 0;
  }
  if (modelo === "metaPropria") {
    return item.meta > 0
      ? Math.min(100, (numeroSeguro(item.valor) / item.meta) * 100)
      : 0;
  }
  return numeroSeguro(item.valor);
}

function progressoDesafioGRUPOS(desafio, ranking) {
  if (!desafio || !MODELOS_DESAFIO_GRUPOS[desafio.modelo]) return null;
  const meta = Math.max(0, numeroSeguro(desafio.meta));
  const lista = (Array.isArray(ranking) ? ranking : []).map(item => ({
    ...item,
    pontuacao: pontuacaoDesafioGRUPOS(desafio.modelo, item, meta),
    bateuMeta: desafio.modelo === "metaValor"
      ? meta > 0 && numeroSeguro(item.valor) >= meta
      : desafio.modelo === "metaPropria"
        ? item.meta > 0 && numeroSeguro(item.valor) >= item.meta
        : false
  }));
  lista.sort((a, b) =>
    b.pontuacao - a.pontuacao || b.valor - a.valor ||
    a.nome.localeCompare(b.nome)
  );
  lista.forEach((item, indice) => { item.posicaoDesafio = indice + 1; });
  return {
    modelo: desafio.modelo,
    rotulo: MODELOS_DESAFIO_GRUPOS[desafio.modelo],
    meta,
    premio: String(desafio.premio || "").slice(0, 120),
    semana: String(desafio.semana || ""),
    lista,
    lider: lista.length && lista[0].pontuacao > 0 ? lista[0] : null
  };
}

// GRUPOS item 20: campeão de uma semana fechada. Empate é
// empate (lista todos), semana sem lançamento não inventa
// campeão.
function campeaoSemanaGRUPOS(desafio, ranking) {
  const progresso = progressoDesafioGRUPOS(desafio, ranking);
  if (!progresso || !progresso.lista.length) {
    return { campeoes: [], empate: false, semLancamento: true };
  }
  const melhor = progresso.lista[0].pontuacao;
  if (!(melhor > 0)) {
    return { campeoes: [], empate: false, semLancamento: true };
  }
  const campeoes = progresso.lista.filter(
    item => item.pontuacao === melhor
  );
  return {
    campeoes,
    empate: campeoes.length > 1,
    semLancamento: false,
    modelo: progresso.modelo,
    premio: progresso.premio,
    semana: progresso.semana
  };
}

// GRUPOS item 13: mensagem pronta do WhatsApp com link que
// já leva o código.
function mensagemConviteGRUPOS(grupo, linkBase) {
  const g = normalizarGrupoGRUPOS(grupo);
  const base = String(linkBase || "").split("?")[0];
  const link = base + "?grupo=" + encodeURIComponent(g.codigoConvite);
  return {
    link,
    mensagem:
      "🏆 Entra para o nosso grupo no MMS!\n\n" +
      "🚗 Grupo: " + g.nome + "\n" +
      "🔑 Código: " + g.codigoConvite + "\n\n" +
      "Abre o link, faz login e toca em Entrar no grupo:\n" +
      link + "\n\n" +
      "Aqui a gente acompanha ranking da semana, desafio da turma " +
      "e quanto sobrou de verdade. Te espero no ranking! 🔥"
  };
}

// GRUPOS item 22: aviso curto dentro do app, sem alerta do
// navegador para sucesso. Confirmação só no destrutivo.
let temporizadorAvisoGrupoGRUPOS = null;
function mostrarAvisoGrupoGRUPOS(mensagem) {
  const caixa = document.getElementById("avisoGrupo");
  if (!caixa) { alert(mensagem); return; }
  caixa.textContent = mensagem;
  caixa.style.display = "block";
  clearTimeout(temporizadorAvisoGrupoGRUPOS);
  temporizadorAvisoGrupoGRUPOS = setTimeout(() => {
    caixa.style.display = "none";
  }, 5000);
}

function atualizarSeloGrupoGRUPOS() {
  const selo = document.getElementById("seloSolicitacoesGrupo");
  if (selo) {
    const total = estadoGrupoGRUPOS.solicitacoesPendentes;
    selo.textContent = total > 0 ? String(total) : "";
    selo.style.display = total > 0 ? "inline-flex" : "none";
  }
  if (typeof atualizarAvisosHome === "function") {
    atualizarAvisosHome();
  }
}

function abrirGrupoHomeGRUPOS() {
  abrirTela("grupoTela");
}

// GRUPOS: grava o cartão público e o convite (coleções
// mínimas). Falha aqui não derruba o grupo: pode ser regra
// nova ainda não publicada; tenta de novo ao abrir.
async function sincronizarCartaoEConviteGRUPOS(grupoId, grupo) {
  const g = normalizarGrupoGRUPOS(grupo);
  try {
    const cartao = cartaoPublicoGrupoGRUPOS(grupoId, g);
    if (cartao) {
      await setDoc(doc(db, "gruposPublicos", grupoId), {
        ...cartao,
        atualizadoEm: serverTimestamp()
      });
    } else {
      await deleteDoc(doc(db, "gruposPublicos", grupoId))
        .catch(() => {});
    }
  } catch (erro) {
    console.warn("GRUPOS: cartão público não gravou:", erro);
  }
  try {
    if (g.codigoConvite) {
      await setDoc(doc(db, "convitesGrupo", g.codigoConvite), {
        codigo: g.codigoConvite,
        grupoId: String(grupoId),
        nome: g.nome,
        cidade: g.cidade,
        donoUid: g.donoUid,
        donoNome: g.donoNome,
        publico: g.publico,
        atualizadoEm: serverTimestamp()
      });
    }
  } catch (erro) {
    console.warn("GRUPOS: convite não gravou:", erro);
  }
}

async function atualizarFichaGrupoGRUPOS(campos) {
  if (!usuarioAtual) return;
  await updateDoc(doc(db, "usuarios", usuarioAtual.uid), campos);
  Object.assign(dadosUsuario, campos);
}

// GRUPOS item 1: reconcilia ficha e grupo ao abrir o app.
// Membro aceito pelo dono entra sozinho; recusado fica
// sabendo; removido sai da ficha; grupo apagado limpa.
let reconciliandoGrupoGRUPOS = false;
async function reconciliarGrupoGRUPOS() {
  if (!usuarioAtual || !dadosUsuario || reconciliandoGrupoGRUPOS) return;
  reconciliandoGrupoGRUPOS = true;
  try {
    await reconciliarGrupoInternoGRUPOS();
  } finally {
    reconciliandoGrupoGRUPOS = false;
  }
}

async function reconciliarGrupoInternoGRUPOS() {
  if (!usuarioAtual || !dadosUsuario) return;
  const uid = usuarioAtual.uid;
  try {
    // Convite vindo do link sobrevive ao login.
    const codigoLink = normalizarCodigoGrupoGRUPOS(
      new URLSearchParams(window.location.search).get("grupo") ||
      localStorage.getItem("mmsConviteGrupo") || ""
    );
    if (codigoLink) {
      localStorage.setItem("mmsConviteGrupo", codigoLink);
      estadoGrupoGRUPOS.conviteCodigo = codigoLink;
    }

    let grupoId = dadosUsuario.grupoId || "";
    let grupo = null;

    if (grupoId) {
      const snap = await getDoc(doc(db, "grupos", grupoId));
      if (snap.exists()) grupo = normalizarGrupoGRUPOS(snap.data());
    }
    // Aceito enquanto estava fora, ou membro fantasma antigo:
    // procura grupo onde ele já é membro.
    if (!grupo || !grupo.membrosUids.includes(uid)) {
      try {
        const achados = await getDocs(query(
          collection(db, "grupos"),
          where("membrosUids", "array-contains", uid)
        ));
        let achado = null;
        achados.forEach(docSnap => {
          if (!achado) {
            achado = {
              id: docSnap.id,
              grupo: normalizarGrupoGRUPOS(docSnap.data())
            };
          }
        });
        if (achado) {
          grupoId = achado.id;
          grupo = achado.grupo;
        } else if (grupo) {
          grupo = null;
          grupoId = "";
        }
      } catch (erroBusca) {
        // Regra antiga sem membrosUids: mantém a ficha como está.
        console.warn("GRUPOS: busca de membro não rodou:", erroBusca);
      }
    }

    if (grupo && grupo.membrosUids.includes(uid)) {
      const papel = grupo.donoUid === uid ? "dono" : "membro";
      const entrouAgora = dadosUsuario.grupoId !== grupoId;
      if (
        entrouAgora ||
        dadosUsuario.grupoNome !== grupo.nome ||
        dadosUsuario.papelGrupo !== papel ||
        dadosUsuario.grupoSolicitacaoId
      ) {
        await atualizarFichaGrupoGRUPOS({
          grupoId,
          grupoNome: grupo.nome,
          papelGrupo: papel,
          codigoConviteGrupo: grupo.codigoConvite || "",
          grupoSolicitacaoId: "",
          grupoSolicitacaoNome: ""
        });
      }
      grupoAtualGRUPOS = { id: grupoId, ...grupo };
      estadoGrupoGRUPOS = {
        ...estadoGrupoGRUPOS,
        grupoId,
        grupoNome: grupo.nome,
        papel,
        solicitacoesPendentes: papel === "dono"
          ? grupo.solicitacoes.length
          : 0,
        aguardandoGrupoNome: ""
      };
      if (entrouAgora) {
        mostrarAvisoGrupoGRUPOS(
          "🎉 Você entrou no grupo " + grupo.nome + "!"
        );
      }
      // Dono mantém cartão/convite em dia ao abrir.
      if (papel === "dono") {
        sincronizarCartaoEConviteGRUPOS(grupoId, grupo);
      }
      sincronizarRankingPublicoSEG(true);
      atualizarSeloGrupoGRUPOS();
      return;
    }

    // Sem grupo de verdade: limpa ficha velha se houver.
    if (dadosUsuario.grupoId) {
      await atualizarFichaGrupoGRUPOS({
        grupoId: "",
        grupoNome: "",
        papelGrupo: "",
        codigoConviteGrupo: ""
      });
      sincronizarRankingPublicoSEG(true);
    }
    grupoAtualGRUPOS = null;
    estadoGrupoGRUPOS.grupoId = "";
    estadoGrupoGRUPOS.grupoNome = "";
    estadoGrupoGRUPOS.papel = "";
    estadoGrupoGRUPOS.solicitacoesPendentes = 0;

    // GRUPOS item 14: solicitação pendente ou recusada.
    const solicitacaoId = dadosUsuario.grupoSolicitacaoId || "";
    if (solicitacaoId) {
      const snap = await getDoc(doc(db, "grupos", solicitacaoId))
        .catch(() => null);
      if (snap && snap.exists()) {
        const grupoPedido = normalizarGrupoGRUPOS(snap.data());
        if (grupoPedido.solicitacoesUids.includes(uid)) {
          estadoGrupoGRUPOS.aguardandoGrupoNome = grupoPedido.nome;
          atualizarSeloGrupoGRUPOS();
          return;
        }
      }
      // Sumiu da fila sem virar membro: foi recusado (ou o
      // grupo acabou). Avisa uma vez e libera para outro.
      const nomePedido = dadosUsuario.grupoSolicitacaoNome || "grupo";
      await atualizarFichaGrupoGRUPOS({
        grupoSolicitacaoId: "",
        grupoSolicitacaoNome: ""
      });
      estadoGrupoGRUPOS.aguardandoGrupoNome = "";
      mostrarAvisoGrupoGRUPOS(
        "Sua solicitação para o grupo " + nomePedido +
        " não foi aceita. Você pode pedir outro grupo ou entrar com código."
      );
    }
    atualizarSeloGrupoGRUPOS();
  } catch (erro) {
    console.warn("GRUPOS: reconciliação não rodou:", erro);
  }
}

// GRUPOS item 8: migração pelo admin, uma vez por abertura.
// Tira e-mails antigos, completa campos, cria cartão e
// convite de todos os grupos. Não apaga grupo nem membro.
let migracaoGruposTentadaGRUPOS = false;
async function migrarGruposAdminGRUPOS(forcarENXUGAR) {
  if (!usuarioEhAdmin()) return { migrados: 0 };
  // ENXUGAR: uma vez por aparelho; botão manual roda de novo.
  if (!forcarENXUGAR &&
      (migracaoGruposTentadaGRUPOS || migracaoJaFeitaENXUGAR("grupos"))) {
    return { migrados: 0, jaFeita: true };
  }
  migracaoGruposTentadaGRUPOS = true;
  try {
    const [gruposSnap, usuariosSnap] = await Promise.all([
      getDocs(collection(db, "grupos")),
      getDocs(collection(db, "usuarios"))
    ]);
    const nomesPorUid = {};
    usuariosSnap.forEach(docSnap => {
      const dados = docSnap.data();
      if (dados && dados.nomeExibicao) {
        nomesPorUid[docSnap.id] = dados.nomeExibicao;
      }
    });
    let migrados = 0;
    const trabalhos = [];
    gruposSnap.forEach(docSnap => {
      trabalhos.push((async () => {
        const bruto = docSnap.data();
        const limpo = normalizarGrupoGRUPOS(bruto, nomesPorUid);
        if (!limpo.codigoConvite) {
          limpo.codigoConvite = gerarCodigoGrupo();
        }
        const precisa =
          bruto.donoEmail !== undefined ||
          !Array.isArray(bruto.membrosUids) ||
          !Array.isArray(bruto.solicitacoes) ||
          typeof bruto.publico !== "boolean" ||
          (bruto.membros || []).some(m => m && m.email) ||
          (bruto.solicitacoes || []).some(s => s && s.email);
        if (precisa) {
          await setDoc(doc(db, "grupos", docSnap.id), {
            ...limpo,
            criadoEm: bruto.criadoEm || serverTimestamp()
          });
          migrados++;
        }
        await sincronizarCartaoEConviteGRUPOS(docSnap.id, limpo);
      })().catch(erro =>
        console.warn("GRUPOS: migração de um grupo falhou:", erro)
      ));
    });
    await Promise.all(trabalhos);
    if (migrados) {
    }
    marcarMigracaoFeitaENXUGAR("grupos");
    return { migrados };
  } catch (erro) {
    console.warn("GRUPOS: migração de grupos não rodou:", erro);
    return { migrados: 0, erro: true };
  }
}

async function codigoGrupoLivreGRUPOS(codigo) {
  try {
    const snap = await getDoc(doc(db, "convitesGrupo", codigo));
    return !snap.exists();
  } catch (erro) {
    return true;
  }
}

async function criarGrupo() {
  if (!usuarioAtual || !dadosUsuario) {
    alert("Faça login primeiro");
    return;
  }
  if (dadosUsuario.grupoId) {
    mostrarAvisoGrupoGRUPOS(
      "Você já está no grupo " + (dadosUsuario.grupoNome || "") +
      ". Para criar outro, saia dele primeiro."
    );
    return;
  }
  const nome = (document.getElementById("novoGrupo")?.value || "")
    .trim().slice(0, 60);
  const cidade = (document.getElementById("cidadeNovoGrupo")?.value || "")
    .trim().slice(0, 60);
  const publico =
    (document.getElementById("publicoNovoGrupo")?.value || "fechado") ===
    "publico";
  if (!nome) {
    mostrarAvisoGrupoGRUPOS("Digite o nome do grupo.");
    return;
  }
  try {
    let codigoConvite = gerarCodigoGrupo();
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      if (await codigoGrupoLivreGRUPOS(codigoConvite)) break;
      codigoConvite = gerarCodigoGrupo();
    }
    const grupo = normalizarGrupoGRUPOS({
      nome,
      cidade,
      publico,
      codigoConvite,
      donoUid: usuarioAtual.uid,
      donoNome: nomeExibicaoGRUPOS(),
      membros: [{
        uid: usuarioAtual.uid,
        nome: nomeExibicaoGRUPOS(),
        papel: "dono"
      }],
      solicitacoes: []
    });
    const grupoRef = await addDoc(collection(db, "grupos"), {
      ...grupo,
      criadoEm: serverTimestamp()
    });
    await atualizarFichaGrupoGRUPOS({
      grupoId: grupoRef.id,
      grupoNome: nome,
      papelGrupo: "dono",
      codigoConviteGrupo: codigoConvite,
      grupoSolicitacaoId: "",
      grupoSolicitacaoNome: ""
    });
    grupoAtualGRUPOS = { id: grupoRef.id, ...grupo };
    await sincronizarCartaoEConviteGRUPOS(grupoRef.id, grupo);
    sincronizarRankingPublicoSEG(true);
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS(
      "👥 Grupo criado! Código " + codigoConvite +
      " — toca em Convidar no WhatsApp para chamar a turma."
    );
  } catch (erro) {
    console.error(erro);
    alert("Erro ao criar grupo. Confira a conexão e tente de novo.");
  }
}

// GRUPOS itens 12 e 13: buscar pelo código mostra o grupo
// e entra direto ao confirmar. Nome exato não é mais chave.
async function buscarGrupoPorCodigoGRUPOS(codigoBruto) {
  const codigo = normalizarCodigoGrupoGRUPOS(codigoBruto);
  if (!codigo) return null;
  const conviteSnap = await getDoc(doc(db, "convitesGrupo", codigo))
    .catch(() => null);
  if (conviteSnap && conviteSnap.exists()) {
    return { codigo, ...conviteSnap.data() };
  }
  // Reserva para grupo antigo ainda sem convite gravado:
  // procura pelo código no documento do grupo.
  try {
    const achados = await getDocs(query(
      collection(db, "grupos"),
      where("codigoConvite", "==", codigo)
    ));
    let achado = null;
    achados.forEach(docSnap => {
      if (!achado) {
        const g = normalizarGrupoGRUPOS(docSnap.data());
        achado = {
          codigo,
          grupoId: docSnap.id,
          nome: g.nome,
          cidade: g.cidade,
          donoNome: g.donoNome,
          publico: g.publico
        };
      }
    });
    return achado;
  } catch (erro) {
    return null;
  }
}

async function buscarGrupo() {
  const campo = document.getElementById("codigoGrupo");
  const resultado = document.getElementById("resultadoBuscaGrupo");
  const codigo = normalizarCodigoGrupoGRUPOS(campo?.value || "");
  if (!resultado) return;
  if (!codigo) {
    resultado.innerHTML =
      "<p>Digite o código do convite, tipo MMS-ABC12.</p>";
    return;
  }
  resultado.innerHTML = "<p>Procurando grupo...</p>";
  const convite = await buscarGrupoPorCodigoGRUPOS(codigo);
  if (!convite || !convite.grupoId) {
    resultado.innerHTML =
      "<p>❌ Código não encontrado. Confira as letras e tente de novo.</p>";
    return;
  }
  const jaParticipo = dadosUsuario &&
    dadosUsuario.grupoId === convite.grupoId;
  const jaTemGrupo = Boolean(dadosUsuario && dadosUsuario.grupoId);
  resultado.innerHTML = `
    <div class="card grupos-cartao-convite">
      <h3>👥 ${escaparHtmlGRUPOS(convite.nome || "Grupo MMS")}</h3>
      <p>Dono: ${escaparHtmlGRUPOS(convite.donoNome || "Motorista")}${
        convite.cidade
          ? " • " + escaparHtmlGRUPOS(convite.cidade)
          : ""
      }</p>
      ${
        jaParticipo
          ? "<p>✅ Você já participa deste grupo.</p>"
          : jaTemGrupo
            ? `<p>Você já está no grupo ${
                escaparHtmlGRUPOS(dadosUsuario.grupoNome || "")
              }. Para trocar, saia dele primeiro.</p>`
            : `<button onclick="entrarComCodigoGrupo('${codigo}')">
                 🚪 Entrar no grupo
               </button>`
      }
    </div>`;
}

function entrarGrupo() {
  buscarGrupo();
}
window.entrarGrupo = entrarGrupo;

async function entrarComCodigoGrupo(codigoBruto) {
  if (!usuarioAtual || !dadosUsuario) {
    alert("Faça login primeiro");
    return;
  }
  if (dadosUsuario.grupoId) {
    mostrarAvisoGrupoGRUPOS(
      "Você já está em um grupo. Para trocar, saia dele primeiro."
    );
    return;
  }
  const codigo = normalizarCodigoGrupoGRUPOS(codigoBruto);
  const convite = await buscarGrupoPorCodigoGRUPOS(codigo);
  if (!convite || !convite.grupoId) {
    mostrarAvisoGrupoGRUPOS("Código não encontrado.");
    return;
  }
  try {
    const grupoRef = doc(db, "grupos", convite.grupoId);
    let grupoFinal = null;
    await runTransaction(db, async transacao => {
      const snap = await transacao.get(grupoRef);
      if (!snap.exists()) throw new Error("Grupo não encontrado.");
      const resultado = aplicarEntradaConviteGRUPOS(
        snap.data(),
        { uid: usuarioAtual.uid, nome: nomeExibicaoGRUPOS() },
        codigo,
        false
      );
      if (!resultado.ok) throw new Error(resultado.erro);
      grupoFinal = resultado.grupo;
      transacao.update(grupoRef, {
        membros: grupoFinal.membros,
        membrosUids: grupoFinal.membrosUids,
        solicitacoes: grupoFinal.solicitacoes,
        solicitacoesUids: grupoFinal.solicitacoesUids,
        ultimoConviteUsado: grupoFinal.ultimoConviteUsado
      });
    });
    await atualizarFichaGrupoGRUPOS({
      grupoId: convite.grupoId,
      grupoNome: grupoFinal.nome,
      papelGrupo: "membro",
      codigoConviteGrupo: grupoFinal.codigoConvite || "",
      grupoSolicitacaoId: "",
      grupoSolicitacaoNome: ""
    });
    localStorage.removeItem("mmsConviteGrupo");
    estadoGrupoGRUPOS.conviteCodigo = "";
    grupoAtualGRUPOS = { id: convite.grupoId, ...grupoFinal };
    sincronizarRankingPublicoSEG(true);
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS(
      "🎉 Você entrou no grupo " + grupoFinal.nome + "!"
    );
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS(
      erro.message || "Erro ao entrar no grupo."
    );
  }
}
window.entrarComCodigoGrupo = entrarComCodigoGrupo;

function dispensarConviteGrupoGRUPOS() {
  localStorage.removeItem("mmsConviteGrupo");
  estadoGrupoGRUPOS.conviteCodigo = "";
  carregarGrupo();
}
window.dispensarConviteGrupoGRUPOS = dispensarConviteGrupoGRUPOS;

async function solicitarEntradaGrupo(grupoId) {
  if (!usuarioAtual || !dadosUsuario) {
    alert("Faça login primeiro");
    return;
  }
  if (dadosUsuario.grupoId) {
    mostrarAvisoGrupoGRUPOS(
      "Você já está no grupo " + (dadosUsuario.grupoNome || "") +
      ". Para trocar, saia dele primeiro."
    );
    return;
  }
  if (dadosUsuario.grupoSolicitacaoId) {
    mostrarAvisoGrupoGRUPOS(
      "Você já tem uma solicitação aguardando o dono do grupo " +
      (dadosUsuario.grupoSolicitacaoNome || "") +
      ". Cancele ela para pedir outro grupo."
    );
    return;
  }
  try {
    const grupoRef = doc(db, "grupos", grupoId);
    let grupoFinal = null;
    await runTransaction(db, async transacao => {
      const snap = await transacao.get(grupoRef);
      if (!snap.exists()) throw new Error("Grupo não encontrado.");
      const resultado = aplicarSolicitacaoGRUPOS(
        snap.data(),
        {
          uid: usuarioAtual.uid,
          nome: nomeExibicaoGRUPOS(),
          criadoEm: new Date().toISOString()
        },
        false
      );
      if (!resultado.ok) throw new Error(resultado.erro);
      grupoFinal = resultado.grupo;
      transacao.update(grupoRef, {
        solicitacoes: grupoFinal.solicitacoes,
        solicitacoesUids: grupoFinal.solicitacoesUids
      });
    });
    await atualizarFichaGrupoGRUPOS({
      grupoSolicitacaoId: grupoId,
      grupoSolicitacaoNome: grupoFinal.nome
    });
    estadoGrupoGRUPOS.aguardandoGrupoNome = grupoFinal.nome;
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS(
      "📨 Solicitação enviada para " + grupoFinal.nome +
      ". Aguardando o dono aceitar."
    );
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS(
      erro.message || "Erro ao enviar solicitação."
    );
  }
}

async function cancelarSolicitacaoGrupo() {
  const grupoId = dadosUsuario && dadosUsuario.grupoSolicitacaoId;
  if (!usuarioAtual || !grupoId) return;
  try {
    const grupoRef = doc(db, "grupos", grupoId);
    await runTransaction(db, async transacao => {
      const snap = await transacao.get(grupoRef);
      if (!snap.exists()) return;
      const resultado = aplicarCancelamentoGRUPOS(
        snap.data(), usuarioAtual.uid
      );
      if (resultado.ok) {
        transacao.update(grupoRef, {
          solicitacoes: resultado.grupo.solicitacoes,
          solicitacoesUids: resultado.grupo.solicitacoesUids
        });
      }
    });
    await atualizarFichaGrupoGRUPOS({
      grupoSolicitacaoId: "",
      grupoSolicitacaoNome: ""
    });
    estadoGrupoGRUPOS.aguardandoGrupoNome = "";
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS("Solicitação cancelada.");
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS("Erro ao cancelar a solicitação.");
  }
}
window.cancelarSolicitacaoGrupo = cancelarSolicitacaoGrupo;

// GRUPOS itens 14 a 16 e 22: tela pelo estado da pessoa.
// Com grupo: ranking da turma primeiro, desafio, convite,
// membros e administração recolhida. Sem grupo: código,
// explorar e criar. Nenhum botão morto, nenhum "Em breve".
async function carregarGrupo() {
  const nomeGrupo = document.getElementById("nomeGrupo");
  if (!nomeGrupo || carregandoGrupoGRUPOS) return;
  carregandoGrupoGRUPOS = true;
  try {
    await reconciliarGrupoGRUPOS();
    const comGrupo = document.getElementById("estadoComGrupo");
    const semGrupo = document.getElementById("estadoSemGrupo");
    const statusGrupo = document.getElementById("statusGrupo");

    if (grupoAtualGRUPOS && dadosUsuario && dadosUsuario.grupoId) {
      const grupo = grupoAtualGRUPOS;
      if (comGrupo) comGrupo.style.display = "block";
      if (semGrupo) semGrupo.style.display = "none";
      nomeGrupo.textContent = grupo.nome;
      const souDono = grupo.donoUid === usuarioAtual.uid;
      if (statusGrupo) {
        statusGrupo.textContent =
          (souDono ? "👑 Você é o dono" : "👥 Você participa") +
          " • " + grupo.membros.length +
          (grupo.membros.length === 1 ? " motorista" : " motoristas") +
          (grupo.cidade ? " • " + grupo.cidade : "") +
          " • " + (grupo.publico ? "Público" : "Fechado");
      }
      desenharRankingGrupoGRUPOS(grupo);
      desenharDesafioGrupoGRUPOS(grupo);
      desenharConviteGrupoGRUPOS(grupo, souDono);
      desenharMembrosGrupoGRUPOS(grupo, souDono);
      desenharSolicitacoesGrupoGRUPOS(grupo, souDono);
      // ADICIONAR-GRUPO: botão só para dono ou admin.
      const btnAdicionar = document.getElementById(
        "btnAdicionarMotoristaGrupo"
      );
      if (btnAdicionar) {
        btnAdicionar.style.display =
          souDono || usuarioEhAdmin() ? "block" : "none";
      }
      const btnApagar = document.getElementById("btnApagarGrupo");
      if (btnApagar) {
        btnApagar.style.display =
          souDono && grupo.membros.length === 1 ? "block" : "none";
      }
      const btnPublico = document.getElementById("btnAlternarPublicoGrupo");
      if (btnPublico) {
        btnPublico.style.display = souDono ? "block" : "none";
        btnPublico.textContent = grupo.publico
          ? "🔒 Tornar grupo fechado"
          : "🌎 Tornar grupo público";
      }
    } else {
      if (comGrupo) comGrupo.style.display = "none";
      if (semGrupo) semGrupo.style.display = "block";
      nomeGrupo.textContent = "Sem grupo";
      if (statusGrupo) {
        statusGrupo.textContent =
          "Entre com código, explore grupos públicos ou crie o seu.";
      }
      await desenharConviteRecebidoGRUPOS();
      desenharAguardandoGrupoGRUPOS();
      await carregarExplorarGrupos();
    }
    atualizarSeloGrupoGRUPOS();
  } catch (erro) {
    console.error("GRUPOS: erro ao carregar tela:", erro);
    mostrarAvisoGrupoGRUPOS(
      "Não consegui carregar o grupo agora. Confira a conexão."
    );
  } finally {
    carregandoGrupoGRUPOS = false;
  }
}

async function desenharConviteRecebidoGRUPOS() {
  const caixa = document.getElementById("cardConviteRecebido");
  if (!caixa) return;
  const codigo = estadoGrupoGRUPOS.conviteCodigo;
  if (!codigo || (dadosUsuario && dadosUsuario.grupoId)) {
    caixa.style.display = "none";
    caixa.innerHTML = "";
    return;
  }
  const convite = await buscarGrupoPorCodigoGRUPOS(codigo);
  if (!convite || !convite.grupoId) {
    caixa.style.display = "none";
    return;
  }
  estadoGrupoGRUPOS.conviteGrupoNome = convite.nome || "";
  caixa.style.display = "block";
  caixa.innerHTML = `
    <h2>🎉 Você foi convidado</h2>
    <p>Grupo <strong>${escaparHtmlGRUPOS(convite.nome || "")}</strong>
    ${convite.cidade ? "• " + escaparHtmlGRUPOS(convite.cidade) : ""}
    • dono ${escaparHtmlGRUPOS(convite.donoNome || "Motorista")}</p>
    <button onclick="entrarComCodigoGrupo('${codigo}')">
      🚪 Entrar no grupo
    </button>
    <button class="secundario" onclick="dispensarConviteGrupoGRUPOS()">
      Agora não
    </button>`;
}

function desenharAguardandoGrupoGRUPOS() {
  const caixa = document.getElementById("cardAguardandoGrupo");
  if (!caixa) return;
  const nome = estadoGrupoGRUPOS.aguardandoGrupoNome ||
    (dadosUsuario && dadosUsuario.grupoSolicitacaoNome) || "";
  if (!nome) {
    caixa.style.display = "none";
    caixa.innerHTML = "";
    return;
  }
  caixa.style.display = "block";
  caixa.innerHTML = `
    <h2>⏳ Solicitação enviada</h2>
    <p>Aguardando o dono do grupo
    <strong>${escaparHtmlGRUPOS(nome)}</strong> aceitar.
    Quando ele aceitar, você entra sozinho ao abrir o MMS.</p>
    <button class="secundario" onclick="cancelarSolicitacaoGrupo()">
      Cancelar solicitação
    </button>`;
}

function entradaPropriaSemanaGRUPOS(chaveSemana) {
  if (!usuarioAtual) return null;
  return entradaPropriaGraficoSEG(
    corridasFirebase.filter(
      item => item && chaveSemanaSEG(item.data) === chaveSemana
    ),
    usuarioAtual.uid,
    nomeExibicaoGRUPOS()
  );
}

function desenharRankingGrupoGRUPOS(grupo) {
  const lista = document.getElementById("rankingGrupoSemana");
  const posicaoCaixa = document.getElementById("posicaoGrupoSemana");
  if (!lista) return;
  const chaveAtual = chaveSemanaSEG(chaveDataLocal(new Date()));
  const ranking = rankingGrupoGRUPOS(
    rankingPublicoDocs, grupo.membros, chaveAtual,
    usuarioAtual ? usuarioAtual.uid : ""
  );
  const propria = entradaPropriaSemanaGRUPOS(chaveAtual);
  if (propria) {
    const eu = ranking.find(item => item.souEu);
    if (eu && propria.valor > eu.valor) {
      eu.valor = propria.valor;
      eu.corridas = propria.corridas;
      eu.lancou = true;
      ranking.sort((a, b) => b.valor - a.valor || b.corridas - a.corridas);
      const primeiro = ranking.length ? ranking[0].valor : 0;
      ranking.forEach((item, indice) => {
        item.posicao = indice + 1;
        item.faltaParaPrimeiro = item.posicao === 1
          ? 0 : Math.max(0, primeiro - item.valor);
      });
    }
  }
  const eu = ranking.find(item => item.souEu);
  if (posicaoCaixa && eu) {
    posicaoCaixa.textContent = eu.posicao === 1
      ? "🏆 Você está em 1º na turma esta semana!"
      : "Você está em " + eu.posicao + "º • faltam " +
        formatarMoeda(eu.faltaParaPrimeiro) + " para o 1º";
  }
  lista.innerHTML = ranking.map(item => `
    <li class="grupos-ranking-linha${item.souEu ? " grupos-eu" : ""}">
      <span class="grupos-ranking-posicao">${
        item.posicao === 1 ? "🥇" :
        item.posicao === 2 ? "🥈" :
        item.posicao === 3 ? "🥉" : item.posicao + "º"
      }</span>
      <span class="grupos-ranking-nome">
        ${escaparHtmlGRUPOS(item.nome)}${item.souEu ? " (você)" : ""}
        <small>${item.lancou
          ? item.corridas + " corridas"
          : "ainda não lançou esta semana"}</small>
      </span>
      <strong>${formatarMoeda(item.valor)}</strong>
    </li>`).join("") ||
    "<li>Nenhum membro ainda. Convide a turma!</li>";
  const atalho = document.getElementById("atalhoComparacaoGeral");
  if (atalho) {
    atalho.textContent =
      "Ver comparação geral — todos os motoristas do MMS";
  }
}

function desenharDesafioGrupoGRUPOS(grupo) {
  const visual = document.getElementById("visualDesafioGrupo");
  const formulario = document.getElementById("formularioDesafioGrupo");
  if (!visual) return;
  const souDono = grupo.donoUid === (usuarioAtual && usuarioAtual.uid);
  if (formulario) {
    formulario.style.display = souDono ? "block" : "none";
  }
  const chaveAtual = chaveSemanaSEG(chaveDataLocal(new Date()));
  const ranking = rankingGrupoGRUPOS(
    rankingPublicoDocs, grupo.membros, chaveAtual,
    usuarioAtual ? usuarioAtual.uid : ""
  );
  let html = "";

  // GRUPOS item 20: campeão da semana passada, calculado
  // dos totais públicos; histórico guardado tem prioridade.
  const historico = Array.isArray(grupo.historicoDesafios)
    ? grupo.historicoDesafios
    : [];
  const ultimo = historico[historico.length - 1];
  if (ultimo && ultimo.campeaoNome) {
    html += `<div class="grupos-campeao">
      🏆 Campeão da semana passada: <strong>${
        escaparHtmlGRUPOS(ultimo.campeaoNome)
      }</strong>${ultimo.empate ? " (empate)" : ""}
      ${ultimo.premio
        ? "• prêmio combinado: " + escaparHtmlGRUPOS(ultimo.premio)
        : ""}
    </div>`;
  }

  const desafio = grupo.desafioSemana;
  if (desafio && desafio.semana === chaveAtual) {
    const progresso = progressoDesafioGRUPOS(desafio, ranking);
    html += `<p><strong>🎯 ${escaparHtmlGRUPOS(progresso.rotulo)}</strong>${
      desafio.modelo === "metaValor" && progresso.meta > 0
        ? " • meta " + formatarMoeda(progresso.meta)
        : ""
    }${progresso.premio
      ? "<br>🎁 Prêmio combinado: " +
        escaparHtmlGRUPOS(progresso.premio)
      : ""}</p>`;
    html += progresso.lista.map(item => {
      const texto = desafio.modelo === "maisCorridas"
        ? item.corridas + " corridas"
        : desafio.modelo === "metaValor" ||
            desafio.modelo === "metaPropria"
          ? Math.round(item.pontuacao) + "%" +
            (item.bateuMeta ? " ✅" : "")
          : formatarMoeda(item.valor);
      const largura = desafio.modelo === "metaValor" ||
          desafio.modelo === "metaPropria"
        ? Math.round(item.pontuacao)
        : progresso.lista[0] && progresso.lista[0].pontuacao > 0
          ? Math.round(
              (item.pontuacao / progresso.lista[0].pontuacao) * 100
            )
          : 0;
      return `<div class="grupos-desafio-linha${item.souEu ? " grupos-eu" : ""}">
        <span>${item.posicaoDesafio}º ${escaparHtmlGRUPOS(item.nome)}</span>
        <span class="grupos-desafio-trilho">
          <span style="width:${largura}%"></span>
        </span>
        <strong>${texto}</strong>
      </div>`;
    }).join("");
    if (progresso.lider) {
      html += `<p>🔥 Ganhando agora: <strong>${
        escaparHtmlGRUPOS(progresso.lider.nome)
      }</strong>. Encerra no domingo.</p>`;
    } else {
      html += "<p>Ninguém pontuou ainda esta semana.</p>";
    }
  } else if (desafio && desafio.semana < chaveAtual) {
    const rankingAnterior = rankingGrupoGRUPOS(
      rankingPublicoDocs, grupo.membros, desafio.semana,
      usuarioAtual ? usuarioAtual.uid : ""
    );
    const resultado = campeaoSemanaGRUPOS(desafio, rankingAnterior);
    html += resultado.semLancamento
      ? "<p>O desafio da semana passada terminou sem lançamento da turma.</p>"
      : `<div class="grupos-campeao">🏆 Campeão do desafio: <strong>${
          escaparHtmlGRUPOS(
            resultado.campeoes.map(c => c.nome).join(" e ")
          )
        }</strong>${resultado.empate ? " (empate)" : ""}${
          resultado.premio
            ? " • prêmio combinado: " +
              escaparHtmlGRUPOS(resultado.premio)
            : ""
        }</div>`;
    html += souDono
      ? `<button onclick="repetirDesafioGrupo()">
           🔁 Repetir desafio esta semana
         </button>`
      : "<p>Aguardando o dono lançar o desafio desta semana.</p>";
    // Dono fecha a semana no histórico ao abrir, uma vez.
    if (souDono && !resultado.semLancamento) {
      registrarCampeaoDesafioGRUPOS(grupo, desafio, resultado);
    }
  } else if (grupo.desafioTitulo || grupo.campeonatoDescricao || grupo.premiacao) {
    html += `<p>🎯 ${escaparHtmlGRUPOS(
      grupo.desafioTitulo || grupo.campeonatoDescricao || "Desafio do grupo"
    )}${grupo.premiacao
      ? "<br>🎁 " + escaparHtmlGRUPOS(grupo.premiacao)
      : ""}</p>`;
    if (souDono) {
      html += "<p>Salve um desafio novo abaixo para acompanhar com progresso.</p>";
    }
  } else {
    html += souDono
      ? "<p>Nenhum desafio esta semana. Escolha um modelo abaixo.</p>"
      : "<p>Nenhum desafio ativo esta semana.</p>";
  }
  visual.innerHTML = html;

  if (souDono) {
    const modelo = document.getElementById("modeloDesafioGrupo");
    const meta = document.getElementById("metaValorDesafioGrupo");
    const premio = document.getElementById("premioDesafioGrupo");
    if (modelo && desafio && desafio.modelo) modelo.value = desafio.modelo;
    if (meta && desafio && desafio.meta) meta.value = desafio.meta;
    if (premio && desafio && desafio.premio) premio.value = desafio.premio;
    atualizarCampoMetaDesafioGRUPOS();
  }
}

function atualizarCampoMetaDesafioGRUPOS() {
  const modelo = document.getElementById("modeloDesafioGrupo")?.value;
  const campo = document.getElementById("campoMetaDesafioGrupo");
  if (campo) {
    campo.style.display = modelo === "metaValor" ? "block" : "none";
  }
}
window.atualizarCampoMetaDesafioGRUPOS = atualizarCampoMetaDesafioGRUPOS;

async function registrarCampeaoDesafioGRUPOS(grupo, desafio, resultado) {
  try {
    const historico = Array.isArray(grupo.historicoDesafios)
      ? [...grupo.historicoDesafios]
      : [];
    if (historico.some(item => item.semana === desafio.semana)) return;
    historico.push({
      semana: desafio.semana,
      modelo: desafio.modelo,
      premio: resultado.premio || "",
      campeaoNome: resultado.campeoes.map(c => c.nome).join(" e "),
      empate: resultado.empate
    });
    await updateDoc(doc(db, "grupos", grupo.id), {
      historicoDesafios: historico.slice(-12)
    });
    grupo.historicoDesafios = historico.slice(-12);
  } catch (erro) {
    console.warn("GRUPOS: campeão não registrado:", erro);
  }
}

function desenharConviteGrupoGRUPOS(grupo, souDono) {
  const codigo = document.getElementById("codigoConviteGrupoTela");
  if (codigo) codigo.textContent = grupo.codigoConvite || "—";
  const btnNovo = document.getElementById("btnNovoCodigoGrupo");
  if (btnNovo) btnNovo.style.display = souDono ? "block" : "none";
}

function desenharMembrosGrupoGRUPOS(grupo, souDono) {
  const lista = document.getElementById("listaGrupo");
  if (!lista) return;
  lista.innerHTML = grupo.membros.map(membro => `
    <li class="grupos-membro-linha">
      <span>${membro.papel === "dono" ? "👑" : "👤"}
        ${escaparHtmlGRUPOS(membro.nome)}
        <small>${membro.papel === "dono" ? "Dono do grupo" : "Membro"}</small>
      </span>
      ${souDono && membro.papel !== "dono" ? `
        <span class="grupos-membro-acoes">
          <button class="secundario"
            onclick="transferirLiderancaGrupo('${membro.uid}')">
            Passar liderança
          </button>
          <button class="secundario"
            onclick="removerMembroGrupo('${membro.uid}')">
            Remover
          </button>
        </span>` : ""}
    </li>`).join("") || "<li>Nenhum membro</li>";
}

function desenharSolicitacoesGrupoGRUPOS(grupo, souDono) {
  const card = document.getElementById("cardSolicitacoesGrupo");
  const lista = document.getElementById("listaSolicitacoesGrupo");
  if (!card || !lista) return;
  card.style.display = souDono ? "block" : "none";
  if (!souDono) return;
  lista.innerHTML = grupo.solicitacoes.length
    ? grupo.solicitacoes.map(item => `
        <div class="item-solicitacao">
          <strong>${escaparHtmlGRUPOS(item.nome)}</strong>
          <span class="grupos-solicitacao-acoes">
            <button onclick="aceitarSolicitacao('${item.uid}')">
              ✅ Aceitar
            </button>
            <button class="secundario"
              onclick="recusarSolicitacao('${item.uid}')">
              Recusar
            </button>
          </span>
        </div>`).join("")
    : "Nenhuma solicitação pendente.";
}

// LIMPEZA1 (29/12/2026): carregarSolicitacoesGrupo removida, sem nenhuma chamada.
async function carregarExplorarGrupos() {
  const lista = document.getElementById("listaExplorarGrupos");
  if (!lista) return;
  lista.innerHTML =
    '<div class="esqueleto-mms" aria-label="Carregando">' +
    "<span></span><span></span><span></span></div>";
  let cartoes = [];
  try {
    const snap = await getDocs(collection(db, "gruposPublicos"));
    snap.forEach(docSnap => {
      cartoes.push({ grupoId: docSnap.id, ...docSnap.data() });
    });
  } catch (erro) {
    console.warn("GRUPOS: explorar público indisponível:", erro);
  }
  if (!cartoes.length) {
    // Reserva enquanto cartão/migração não rodaram.
    try {
      const snap = await getDocs(query(
        collection(db, "grupos"),
        where("publico", "==", true)
      ));
      snap.forEach(docSnap => {
        const cartao = cartaoPublicoGrupoGRUPOS(
          docSnap.id, docSnap.data()
        );
        if (cartao) cartoes.push(cartao);
      });
    } catch (erro) {
      console.warn("GRUPOS: reserva do explorar falhou:", erro);
    }
  }
  window.__cartoesExplorarGRUPOS = cartoes;
  desenharExplorarGRUPOS();
}

function desenharExplorarGRUPOS() {
  const lista = document.getElementById("listaExplorarGrupos");
  if (!lista) return;
  const busca = document.getElementById("buscaExplorarGrupos")?.value || "";
  const cartoes = filtrarExplorarGRUPOS(
    window.__cartoesExplorarGRUPOS || [],
    busca,
    dadosUsuario && dadosUsuario.grupoId
  );
  const jaTemGrupo = Boolean(dadosUsuario && dadosUsuario.grupoId);
  const aguardando = Boolean(
    dadosUsuario && dadosUsuario.grupoSolicitacaoId
  );
  lista.innerHTML = cartoes.length
    ? cartoes.map(cartao => `
        <div class="card-grupo-publico">
          <h3>🏆 ${escaparHtmlGRUPOS(cartao.nome || "Grupo MMS")}</h3>
          <p>👑 ${escaparHtmlGRUPOS(cartao.donoNome || "Motorista")}${
            cartao.cidade
              ? " • " + escaparHtmlGRUPOS(cartao.cidade)
              : ""
          }</p>
          <p>👥 ${numeroSeguro(cartao.quantidadeMembros)} membros</p>
          ${jaTemGrupo
            ? `<p>Você já está no grupo ${
                escaparHtmlGRUPOS(dadosUsuario.grupoNome || "")
              }.</p>`
            : aguardando
              ? "<p>⏳ Você já tem uma solicitação aguardando.</p>"
              : `<button onclick="solicitarEntradaGrupo('${cartao.grupoId}')">
                   📨 Solicitar entrada
                 </button>`}
        </div>`).join("")
    : "<p>Nenhum grupo público encontrado. Entre com código ou crie o seu.</p>";
}
window.desenharExplorarGRUPOS = desenharExplorarGRUPOS;

// GRUPOS itens 1, 7 e 10: aceitar/recusar/sair/remover/
// transferir em transação, só mexendo no grupo. A ficha da
// outra pessoa se sincroniza quando ela abrir o app.
async function transacaoGrupoGRUPOS(aplicar, campos) {
  const grupoId = dadosUsuario && dadosUsuario.grupoId;
  if (!usuarioAtual || !grupoId) {
    throw new Error("Grupo não encontrado.");
  }
  const grupoRef = doc(db, "grupos", grupoId);
  let grupoFinal = null;
  await runTransaction(db, async transacao => {
    const snap = await transacao.get(grupoRef);
    if (!snap.exists()) throw new Error("Grupo não encontrado.");
    const resultado = aplicar(snap.data());
    if (!resultado.ok) throw new Error(resultado.erro);
    grupoFinal = resultado.grupo;
    transacao.update(grupoRef, campos(grupoFinal));
  });
  grupoAtualGRUPOS = { id: grupoId, ...grupoFinal };
  return grupoFinal;
}

async function aceitarSolicitacao(uidSolicitante) {
  try {
    const grupo = await transacaoGrupoGRUPOS(
      dados => aplicarAceiteGRUPOS(dados, uidSolicitante),
      g => ({
        membros: g.membros,
        membrosUids: g.membrosUids,
        solicitacoes: g.solicitacoes,
        solicitacoesUids: g.solicitacoesUids
      })
    );
    await sincronizarCartaoEConviteGRUPOS(dadosUsuario.grupoId, grupo);
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS(
      "✅ Solicitação aceita! A pessoa entra ao abrir o MMS."
    );
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS(erro.message || "Erro ao aceitar.");
  }
}
window.aceitarSolicitacao = aceitarSolicitacao;

// ADICIONAR-GRUPO (28/12/2026): tela de adicionar motorista
// já aprovado direto ao grupo. Fonte da lista é o
// rankingPublico já carregado (nome/total, sem e-mail);
// gravação na mesma transação do aceite de solicitação.
// As regras atuais já permitem dono/admin atualizar o
// grupo, então não precisa de regra Firebase nova. A ficha
// do motorista se sincroniza quando ele abrir o MMS.
let adicionandoMotoristaGRUPOS = false;

function podeAdicionarMotoristaGrupoGRUPOS() {
  return Boolean(
    grupoAtualGRUPOS && usuarioAtual &&
    (grupoAtualGRUPOS.donoUid === usuarioAtual.uid ||
      usuarioEhAdmin())
  );
}

function abrirAdicionarGrupo() {
  if (!podeAdicionarMotoristaGrupoGRUPOS()) {
    mostrarAvisoGrupoGRUPOS(
      "Só o dono do grupo ou o admin pode adicionar motorista."
    );
    return;
  }
  abrirTela("adicionarGrupoTela");
}
window.abrirAdicionarGrupo = abrirAdicionarGrupo;

let temporizadorAvisoAdicionarGRUPOS = null;
function mostrarAvisoAdicionarGrupoGRUPOS(mensagem) {
  const caixa = document.getElementById("avisoAdicionarGrupo");
  if (!caixa) { alert(mensagem); return; }
  caixa.textContent = mensagem;
  caixa.style.display = "block";
  clearTimeout(temporizadorAvisoAdicionarGRUPOS);
  temporizadorAvisoAdicionarGRUPOS = setTimeout(() => {
    caixa.style.display = "none";
  }, 5000);
}

function desenharAdicionarGrupoGRUPOS() {
  const lista = document.getElementById("listaAdicionarGrupo");
  const subtitulo = document.getElementById("subtituloAdicionarGrupo");
  if (!lista) return;
  if (!grupoAtualGRUPOS || !dadosUsuario || !dadosUsuario.grupoId) {
    lista.innerHTML =
      "<p>⚠️ Grupo não carregado. Volte para a tela do grupo " +
      "e tente de novo.</p>";
    return;
  }
  if (subtitulo) {
    subtitulo.textContent =
      "Motoristas do MMS • grupo " + grupoAtualGRUPOS.nome;
  }
  const busca = document.getElementById("buscaAdicionarGrupo")?.value || "";
  const chaveAtual = chaveSemanaSEG(chaveDataLocal(new Date()));
  const motoristas = listaAdicionarGrupoGRUPOS(
    rankingPublicoDocs, grupoAtualGRUPOS,
    dadosUsuario.grupoId, chaveAtual, busca
  );
  if (!motoristas.length) {
    lista.innerHTML = busca
      ? "<p>Nenhum motorista encontrado com esse nome.</p>"
      : "<p>Nenhum motorista apareceu ainda. " +
        "Quem criar conta entra na lista ao abrir o MMS.</p>";
    return;
  }
  lista.innerHTML = motoristas.map(item => {
    const iniciais = item.nome.trim().split(/\s+/)
      .slice(0, 2).map(parte => parte.charAt(0).toUpperCase()).join("");
    const detalhe = item.valor > 0
      ? formatarMoeda(item.valor) + " esta semana" +
        (item.corridas ? " • " + item.corridas + " corridas" : "")
      : "ainda não lançou esta semana";
    const acao = item.estado === "membro"
      ? '<span class="adicionar-grupo-ja">✅ Já está no grupo</span>'
      : item.estado === "outro-grupo"
        ? '<span class="adicionar-grupo-outro">Já está em outro grupo</span>'
        : `<button class="adicionar-grupo-btn"
             ${adicionandoMotoristaGRUPOS ? "disabled" : ""}
             onclick="adicionarMotoristaGrupo('${item.uid}')">
             Adicionar
           </button>`;
    return `<div class="adicionar-grupo-linha">
      <span class="adicionar-grupo-avatar" aria-hidden="true">${escaparHtmlGRUPOS(iniciais || "M")}</span>
      <span class="adicionar-grupo-nome">
        ${escaparHtmlGRUPOS(item.nome)}${item.estado === "solicitou" ? " <small>pediu para entrar</small>" : ""}
        <small>${detalhe}</small>
      </span>
      ${acao}
    </div>`;
  }).join("");
}
window.desenharAdicionarGrupoGRUPOS = desenharAdicionarGrupoGRUPOS;

async function adicionarMotoristaGrupo(uidAlvo) {
  if (adicionandoMotoristaGRUPOS) return;
  if (!podeAdicionarMotoristaGrupoGRUPOS()) {
    mostrarAvisoAdicionarGrupoGRUPOS(
      "Só o dono do grupo ou o admin pode adicionar motorista."
    );
    return;
  }
  const docPublico = rankingPublicoDocs.find(
    d => String(d.uid || d.id || "") === String(uidAlvo || "")
  );
  if (!docPublico) {
    mostrarAvisoAdicionarGrupoGRUPOS("Motorista não encontrado na lista.");
    return;
  }
  const nome = String(docPublico.nomeExibicao || "Motorista").slice(0, 60);
  const jaEmOutroGrupo = Boolean(
    docPublico.grupoId &&
    String(docPublico.grupoId) !== String(dadosUsuario.grupoId)
  );
  if (!confirm(
    "Adicionar " + nome + " ao grupo " + grupoAtualGRUPOS.nome +
    "? Ele entra ao abrir o MMS."
  )) {
    return;
  }
  adicionandoMotoristaGRUPOS = true;
  desenharAdicionarGrupoGRUPOS();
  try {
    const grupo = await transacaoGrupoGRUPOS(
      dados => aplicarAdicaoDiretaGRUPOS(
        dados,
        { uid: String(uidAlvo), nome },
        usuarioAtual.uid,
        usuarioEhAdmin(),
        jaEmOutroGrupo
      ),
      g => ({
        membros: g.membros,
        membrosUids: g.membrosUids,
        solicitacoes: g.solicitacoes,
        solicitacoesUids: g.solicitacoesUids
      })
    );
    await sincronizarCartaoEConviteGRUPOS(dadosUsuario.grupoId, grupo);
    if (grupo.donoUid === usuarioAtual.uid) {
      estadoGrupoGRUPOS.solicitacoesPendentes = grupo.solicitacoes.length;
      atualizarSeloGrupoGRUPOS();
    }
    mostrarAvisoAdicionarGrupoGRUPOS(
      "✅ " + nome + " adicionado! Ele entra ao abrir o MMS."
    );
  } catch (erro) {
    console.error(erro);
    mostrarAvisoAdicionarGrupoGRUPOS(
      erro.message || "Erro ao adicionar motorista."
    );
  } finally {
    adicionandoMotoristaGRUPOS = false;
    desenharAdicionarGrupoGRUPOS();
  }
}
window.adicionarMotoristaGrupo = adicionarMotoristaGrupo;


async function recusarSolicitacao(uidSolicitante) {
  try {
    await transacaoGrupoGRUPOS(
      dados => aplicarRecusaGRUPOS(dados, uidSolicitante),
      g => ({
        solicitacoes: g.solicitacoes,
        solicitacoesUids: g.solicitacoesUids
      })
    );
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS("Solicitação recusada.");
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS(erro.message || "Erro ao recusar.");
  }
}
window.recusarSolicitacao = recusarSolicitacao;

async function removerMembroGrupo(uidAlvo) {
  if (!confirm("Remover este motorista do grupo? Ele continua na comparação geral.")) {
    return;
  }
  try {
    const grupo = await transacaoGrupoGRUPOS(
      dados => aplicarRemocaoGRUPOS(dados, uidAlvo, usuarioAtual.uid),
      g => ({ membros: g.membros, membrosUids: g.membrosUids })
    );
    await sincronizarCartaoEConviteGRUPOS(dadosUsuario.grupoId, grupo);
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS("Membro removido do grupo.");
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS(erro.message || "Erro ao remover.");
  }
}
window.removerMembroGrupo = removerMembroGrupo;

async function transferirLiderancaGrupo(uidNovoDono) {
  if (!confirm("Passar a liderança do grupo para este motorista?")) {
    return;
  }
  try {
    const grupo = await transacaoGrupoGRUPOS(
      dados => aplicarTransferenciaGRUPOS(
        dados, uidNovoDono, usuarioAtual.uid
      ),
      g => ({
        donoUid: g.donoUid,
        donoNome: g.donoNome,
        membros: g.membros,
        membrosUids: g.membrosUids
      })
    );
    await atualizarFichaGrupoGRUPOS({ papelGrupo: "membro" });
    await sincronizarCartaoEConviteGRUPOS(dadosUsuario.grupoId, grupo);
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS("👑 Liderança passada. Você continua no grupo como membro.");
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS(erro.message || "Erro ao transferir.");
  }
}
window.transferirLiderancaGrupo = transferirLiderancaGrupo;

async function sairDoGrupo() {
  if (!usuarioAtual || !dadosUsuario?.grupoId) {
    mostrarAvisoGrupoGRUPOS("Grupo não encontrado.");
    return;
  }
  const souDonoSozinho = grupoAtualGRUPOS &&
    grupoAtualGRUPOS.donoUid === usuarioAtual.uid &&
    grupoAtualGRUPOS.membros.length === 1;
  if (!confirm(
    souDonoSozinho
      ? "Você é o único membro. Sair apaga o grupo. Continuar?"
      : "Deseja sair deste grupo? Você continua na comparação geral."
  )) {
    return;
  }
  try {
    const grupoId = dadosUsuario.grupoId;
    const grupoRef = doc(db, "grupos", grupoId);
    let apagar = false;
    let grupoFinal = null;
    await runTransaction(db, async transacao => {
      const snap = await transacao.get(grupoRef);
      if (!snap.exists()) { apagar = false; return; }
      const resultado = aplicarSaidaGRUPOS(
        snap.data(), usuarioAtual.uid
      );
      if (!resultado.ok) throw new Error(resultado.erro);
      apagar = resultado.apagarGrupo;
      grupoFinal = resultado.grupo;
      if (apagar) {
        transacao.delete(grupoRef);
      } else {
        transacao.update(grupoRef, {
          membros: grupoFinal.membros,
          membrosUids: grupoFinal.membrosUids
        });
      }
    });
    if (apagar) {
      await deleteDoc(doc(db, "gruposPublicos", grupoId)).catch(() => {});
      if (grupoFinal && grupoFinal.codigoConvite) {
        await deleteDoc(
          doc(db, "convitesGrupo", grupoFinal.codigoConvite)
        ).catch(() => {});
      }
    }
    await atualizarFichaGrupoGRUPOS({
      grupoId: "",
      grupoNome: "",
      papelGrupo: "",
      codigoConviteGrupo: ""
    });
    grupoAtualGRUPOS = null;
    sincronizarRankingPublicoSEG(true);
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS(
      apagar ? "Grupo apagado." : "Você saiu do grupo."
    );
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS(erro.message || "Erro ao sair do grupo.");
  }
}
window.sairDoGrupo = sairDoGrupo;

async function apagarGrupo() {
  // Mesmo caminho do sair sendo dono sozinho, com nome claro.
  return sairDoGrupo();
}
window.apagarGrupo = apagarGrupo;

async function alternarPublicoGrupo() {
  if (!grupoAtualGRUPOS || !dadosUsuario?.grupoId) return;
  const novoPublico = !grupoAtualGRUPOS.publico;
  if (!confirm(
    novoPublico
      ? "Tornar o grupo público? Ele aparece no Explorar e aceita solicitação."
      : "Tornar o grupo fechado? Ele some do Explorar e só entra quem tem código."
  )) {
    return;
  }
  try {
    await updateDoc(doc(db, "grupos", dadosUsuario.grupoId), {
      publico: novoPublico,
      privado: !novoPublico
    });
    grupoAtualGRUPOS.publico = novoPublico;
    grupoAtualGRUPOS.privado = !novoPublico;
    await sincronizarCartaoEConviteGRUPOS(
      dadosUsuario.grupoId, grupoAtualGRUPOS
    );
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS(
      novoPublico ? "🌎 Grupo público." : "🔒 Grupo fechado."
    );
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS("Erro ao mudar o grupo.");
  }
}
window.alternarPublicoGrupo = alternarPublicoGrupo;

async function gerarNovoCodigoGrupo() {
  if (!grupoAtualGRUPOS || !dadosUsuario?.grupoId) return;
  if (!confirm("Gerar código novo? O código antigo para de funcionar.")) {
    return;
  }
  try {
    const antigo = grupoAtualGRUPOS.codigoConvite;
    let novo = gerarCodigoGrupo();
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      if (await codigoGrupoLivreGRUPOS(novo)) break;
      novo = gerarCodigoGrupo();
    }
    await updateDoc(doc(db, "grupos", dadosUsuario.grupoId), {
      codigoConvite: novo
    });
    grupoAtualGRUPOS.codigoConvite = novo;
    if (antigo) {
      await deleteDoc(doc(db, "convitesGrupo", antigo)).catch(() => {});
    }
    await sincronizarCartaoEConviteGRUPOS(
      dadosUsuario.grupoId, grupoAtualGRUPOS
    );
    await atualizarFichaGrupoGRUPOS({ codigoConviteGrupo: novo });
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS("🔑 Código novo: " + novo);
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS("Erro ao gerar código novo.");
  }
}
window.gerarNovoCodigoGrupo = gerarNovoCodigoGrupo;

async function copiarCodigoGrupo() {
  const codigo = grupoAtualGRUPOS && grupoAtualGRUPOS.codigoConvite;
  if (!codigo) return;
  try {
    await navigator.clipboard.writeText(codigo);
    mostrarAvisoGrupoGRUPOS("🔑 Código copiado: " + codigo);
  } catch (erro) {
    mostrarAvisoGrupoGRUPOS("Código do grupo: " + codigo);
  }
}
window.copiarCodigoGrupo = copiarCodigoGrupo;

// GRUPOS itens 4, 12 e 13: compartilhar de verdade, com
// folha do celular, WhatsApp e copiar como reservas.
async function compartilharGrupo() {
  if (!grupoAtualGRUPOS) {
    mostrarAvisoGrupoGRUPOS("Você ainda não está em um grupo.");
    return;
  }
  const base = window.location.origin + window.location.pathname;
  const { mensagem } = mensagemConviteGRUPOS(grupoAtualGRUPOS, base);
  if (navigator.share) {
    try {
      await navigator.share({
        title: "Grupo no MMS",
        text: mensagem
      });
      return;
    } catch (erro) {
      if (erro && erro.name === "AbortError") return;
    }
  }
  window.open(
    "https://wa.me/?text=" + encodeURIComponent(mensagem),
    "_blank"
  );
}
window.compartilharGrupo = compartilharGrupo;

function convidarWhatsAppGrupo() {
  if (!grupoAtualGRUPOS) return;
  const base = window.location.origin + window.location.pathname;
  const { mensagem } = mensagemConviteGRUPOS(grupoAtualGRUPOS, base);
  window.open(
    "https://wa.me/?text=" + encodeURIComponent(mensagem),
    "_blank"
  );
}
window.convidarWhatsAppGrupo = convidarWhatsAppGrupo;

// GRUPOS itens 5, 19 e 20: um desafio só, com modelo,
// meta quando precisa e prêmio em texto combinado.
async function salvarDesafioGrupo() {
  if (!usuarioAtual || !dadosUsuario?.grupoId || !grupoAtualGRUPOS) {
    mostrarAvisoGrupoGRUPOS("Grupo não encontrado.");
    return;
  }
  if (grupoAtualGRUPOS.donoUid !== usuarioAtual.uid) {
    mostrarAvisoGrupoGRUPOS("Só o dono lança o desafio do grupo.");
    return;
  }
  const modelo = document.getElementById("modeloDesafioGrupo")?.value ||
    "maiorTotal";
  const meta = Math.max(
    0, numeroSeguro(document.getElementById("metaValorDesafioGrupo")?.value)
  );
  const premio = (document.getElementById("premioDesafioGrupo")?.value || "")
    .trim().slice(0, 120);
  if (modelo === "metaValor" && meta <= 0) {
    mostrarAvisoGrupoGRUPOS("Digite a meta de valor do desafio.");
    return;
  }
  const desafioSemana = {
    modelo,
    meta: modelo === "metaValor" ? meta : 0,
    premio,
    semana: chaveSemanaSEG(chaveDataLocal(new Date()))
  };
  try {
    await updateDoc(doc(db, "grupos", dadosUsuario.grupoId), {
      desafioSemana,
      desafioTitulo: "",
      campeonatoDescricao: "",
      premiacao: ""
    });
    grupoAtualGRUPOS.desafioSemana = desafioSemana;
    grupoAtualGRUPOS.desafioTitulo = "";
    grupoAtualGRUPOS.campeonatoDescricao = "";
    grupoAtualGRUPOS.premiacao = "";
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS("🎯 Desafio da semana lançado!");
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS("Erro ao salvar o desafio.");
  }
}
window.salvarDesafioGrupo = salvarDesafioGrupo;

async function repetirDesafioGrupo() {
  const anterior = grupoAtualGRUPOS && grupoAtualGRUPOS.desafioSemana;
  if (!anterior) return;
  const modelo = document.getElementById("modeloDesafioGrupo");
  const meta = document.getElementById("metaValorDesafioGrupo");
  const premio = document.getElementById("premioDesafioGrupo");
  if (modelo) modelo.value = anterior.modelo || "maiorTotal";
  if (meta) meta.value = anterior.meta || "";
  if (premio) premio.value = anterior.premio || "";
  atualizarCampoMetaDesafioGRUPOS();
  return salvarDesafioGrupo();
}
window.repetirDesafioGrupo = repetirDesafioGrupo;

// GRUPOS item 4: limpar eventos existia no botão, mas a
// função não existia. Agora limpa com confirmação.
async function removerDesafioGrupo() {
  if (!usuarioAtual || !dadosUsuario?.grupoId || !grupoAtualGRUPOS) {
    mostrarAvisoGrupoGRUPOS("Grupo não encontrado.");
    return;
  }
  if (grupoAtualGRUPOS.donoUid !== usuarioAtual.uid) {
    mostrarAvisoGrupoGRUPOS("Só o dono limpa o desafio do grupo.");
    return;
  }
  if (!confirm("Limpar o desafio do grupo?")) return;
  try {
    await updateDoc(doc(db, "grupos", dadosUsuario.grupoId), {
      desafioSemana: null,
      desafioTitulo: "",
      campeonatoDescricao: "",
      premiacao: ""
    });
    grupoAtualGRUPOS.desafioSemana = null;
    await carregarGrupo();
    mostrarAvisoGrupoGRUPOS("Desafio limpo.");
  } catch (erro) {
    console.error(erro);
    mostrarAvisoGrupoGRUPOS("Erro ao limpar o desafio.");
  }
}
window.removerDesafioGrupo = removerDesafioGrupo;

async function carregarEventosGrupo() {
  if (grupoAtualGRUPOS) desenharDesafioGrupoGRUPOS(grupoAtualGRUPOS);
}
window.carregarEventosGrupo = carregarEventosGrupo;
window.abrirGrupoHomeGRUPOS = abrirGrupoHomeGRUPOS;
window.reconciliarGrupoGRUPOS = reconciliarGrupoGRUPOS;
window.migrarGruposAdminGRUPOS = migrarGruposAdminGRUPOS;

/* =====================================================
   G4/G6/G10: funções puras dos gastos (testáveis)
   ===================================================== */

// G6: alimentação nasce pessoal, o resto nasce do carro.
function tipoGastoPadrao(categoria) {
  return categoria === "alimentacao" ? "pessoal" : "carro";
}

// G6: gasto antigo sem tipoGasto usa o padrão da categoria.
function tipoGastoDoGasto(gasto) {
  if (gasto && (gasto.tipoGasto === "carro" || gasto.tipoGasto === "pessoal")) {
    return gasto.tipoGasto;
  }
  return tipoGastoPadrao(gasto && gasto.categoria);
}

// G6: "sobrou do trabalho" desconta só o carro; "sobrou depois
// dos gastos pessoais" desconta tudo (igual ao lucro atual).
function separarSobrouTrabalhoPessoal(faturamento, gastos) {
  let gastosCarro = 0;
  let gastosPessoais = 0;
  for (const gasto of gastos || []) {
    if (tipoGastoDoGasto(gasto) === "pessoal") {
      gastosPessoais += numeroSeguro(gasto && gasto.valor);
    } else {
      gastosCarro += numeroSeguro(gasto && gasto.valor);
    }
  }
  const total = gastosCarro + gastosPessoais;
  const fat = numeroSeguro(faturamento);
  return {
    gastosCarro,
    gastosPessoais,
    totalGastos: total,
    sobrouTrabalho: fat - gastosCarro,
    sobrouDepoisPessoais: fat - total
  };
}

// G4: campo opcional vazio/inválido vira null, nunca NaN.
function numeroOpcionalPositivo(valor) {
  if (valor === "" || valor === null || valor === undefined) return null;
  const numero = Number(valor);
  return Number.isFinite(numero) && numero > 0 ? numero : null;
}

// G4: custo por km pelo método do tanque cheio simplificado.
// Ordena os abastecimentos com km do painel pelo km; em cada
// trecho entre abastecimentos consecutivos, os litros e o valor
// considerados são os do abastecimento seguinte (o que repôs o
// que foi gasto no trecho). Só entra trecho com km maior que o
// anterior (km igual é ignorado) e com litros informados no
// abastecimento seguinte, para km, litros e valor serem do
// mesmo trecho. Custo total por km usa todos os gastos do
// período selecionado divididos pelos km rodados nesses trechos.
function calcularCustoPorKm(gastosPeriodo, totalGastosPeriodo) {
  const abastecimentos = (gastosPeriodo || [])
    .filter(gasto =>
      gasto &&
      gasto.categoria === "combustivel" &&
      numeroOpcionalPositivo(gasto.kmPainel) !== null
    )
    .map(gasto => ({
      kmPainel: numeroOpcionalPositivo(gasto.kmPainel),
      litros: numeroOpcionalPositivo(gasto.litros),
      valor: numeroSeguro(gasto.valor),
      data: gasto.data || null
    }))
    .sort((a, b) => a.kmPainel - b.kmPainel);

  let kmRodados = 0;
  let litrosConsumidos = 0;
  let valorCombustivel = 0;

  for (let i = 1; i < abastecimentos.length; i++) {
    const trechoKm =
      abastecimentos[i].kmPainel - abastecimentos[i - 1].kmPainel;
    if (trechoKm <= 0) continue;
    if (abastecimentos[i].litros === null) continue;
    kmRodados += trechoKm;
    litrosConsumidos += abastecimentos[i].litros;
    valorCombustivel += abastecimentos[i].valor;
  }

  const temKm = kmRodados > 0;
  const consumoBruto =
    temKm && litrosConsumidos > 0 ? kmRodados / litrosConsumidos : null;
  // MAT6 item 6: consumo fora da faixa plausível (km do
  // painel digitado errado, ex.: 10.000 -> 100.000 gerando
  // 4.500 km/l) não vira número na tela: vira aviso para
  // conferir o km. O método estimativo não muda.
  const consumoPlausivel =
    consumoBruto !== null && consumoBruto >= 3 && consumoBruto <= 30;
  const avisoConsumo = consumoBruto !== null && !consumoPlausivel;

  // MAT6 item 6: custo total/km só com base mínima de km e
  // só com os gastos do período dos trechos medidos (entre o
  // primeiro e o último abastecimento com km), não todos os
  // gastos do mês divididos por um trecho curto de 100 km.
  const KM_MINIMO_CUSTO_TOTAL = 300;
  let totalGastosBase = numeroSeguro(totalGastosPeriodo);
  const datasAbastecimentos = abastecimentos
    .map(abastecimento => abastecimento.data)
    .filter(Boolean)
    .sort();
  if (datasAbastecimentos.length >= 2) {
    const primeiraData = datasAbastecimentos[0];
    const ultimaData =
      datasAbastecimentos[datasAbastecimentos.length - 1];
    totalGastosBase = (gastosPeriodo || [])
      .filter(gasto =>
        gasto && gasto.data &&
        gasto.data >= primeiraData && gasto.data <= ultimaData
      )
      .reduce((soma, gasto) => soma + numeroSeguro(gasto.valor), 0);
  }
  const baseSuficienteCustoTotal =
    temKm && kmRodados >= KM_MINIMO_CUSTO_TOTAL && consumoPlausivel;

  return {
    kmRodados,
    litrosConsumidos,
    valorCombustivel,
    consumoKmPorLitro: consumoPlausivel ? consumoBruto : null,
    consumoBrutoKmPorLitro: consumoBruto,
    avisoConsumo,
    custoCombustivelPorKm:
      temKm && consumoPlausivel ? valorCombustivel / kmRodados : null,
    custoTotalPorKm: baseSuficienteCustoTotal
      ? totalGastosBase / kmRodados
      : null,
    totalGastosBase,
    kmMinimoCustoTotal: KM_MINIMO_CUSTO_TOTAL,
    baseInsuficienteCustoTotal:
      temKm && consumoPlausivel && kmRodados < KM_MINIMO_CUSTO_TOTAL
  };
}

// G10: próxima data da recorrência (semanal +7 dias, mensal
// +1 mês, com o dia limitado ao último dia do mês seguinte,
// ex.: 31/01 mensal vira 28/02). Data inválida vira null.
function proximaDataRecorrencia(dataTexto, recorrencia) {
  const partes = String(dataTexto || "").split("-");
  if (partes.length !== 3) return null;
  const ano = Number(partes[0]);
  const mes = Number(partes[1]);
  const dia = Number(partes[2]);
  if (!ano || mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;

  let data = new Date(ano, mes - 1, dia);
  if (
    data.getFullYear() !== ano ||
    data.getMonth() !== mes - 1 ||
    data.getDate() !== dia
  ) {
    return null;
  }

  if (recorrencia === "semanal") {
    data.setDate(data.getDate() + 7);
  } else if (recorrencia === "mensal") {
    const ultimoDiaMesSeguinte = new Date(ano, mes + 1, 0).getDate();
    data = new Date(ano, mes, Math.min(dia, ultimoDiaMesSeguinte));
  } else {
    return null;
  }

  return data.getFullYear() + "-" +
    String(data.getMonth() + 1).padStart(2, "0") + "-" +
    String(data.getDate()).padStart(2, "0");
}

// G10: ocorrências vencidas (proximaData <= hoje), com trava de
// segurança de no máximo 24 por gasto em cada carregamento.
// Devolve as datas a lançar e a nova proximaData do original.
function datasRecorrentesVencidas(proximaData, recorrencia, hojeTexto) {
  const datas = [];
  let proxima = proximaData;
  while (
    proxima &&
    hojeTexto &&
    proxima <= hojeTexto &&
    datas.length < 24
  ) {
    datas.push(proxima);
    proxima = proximaDataRecorrencia(proxima, recorrencia);
  }
  return { datas, novaProximaData: proxima };
}


/* =====================================================
   G5/G9: funções puras de reserva e alerta (testáveis)
   G5: custo fixo/reserva é só lembrança de separar o
   dinheiro; nada aqui entra no lucro.
   ===================================================== */

// G5: guardado estimado = dias trabalhados × valor a separar
// por dia trabalhado, com teto no valor do compromisso.
function guardadoEstimado(valorCompromisso, valorDia, diasTrabalhadosDesde) {
  const valor = Math.max(0, numeroSeguro(valorCompromisso));
  const porDia = Math.max(0, numeroSeguro(valorDia));
  const dias = Math.max(0, Math.floor(numeroSeguro(diasTrabalhadosDesde)));
  const guardado = Math.min(valor, porDia * dias);
  return {
    guardado,
    falta: Math.max(0, valor - guardado),
    percentual: valor > 0 ? Math.min(100, Math.round((guardado / valor) * 100)) : 0,
    diasTrabalhadosDesde: dias
  };
}

// G5: quanto separar hoje por compromisso. Futuro usa o ritmo;
// vencendo hoje ou vencido, o valor inteiro está pendente hoje
// (antes esses dois sumiam do total do ritmo geral).
function valorSepararHoje(valorCompromisso, ritmo) {
  const valor = Math.max(0, numeroSeguro(valorCompromisso));
  if (!ritmo || valor <= 0) return 0;
  if (ritmo.situacao === "futuro") {
    return Math.min(valor, Math.max(0, numeroSeguro(ritmo.valorDia)));
  }
  return valor;
}

// G5: reserva de manutenção (ex.: pneus em 12 meses): valor a
// separar por dia trabalhado até o prazo, usando a frequência
// real de trabalho; sem frequência, usa os dias corridos.
// Prazo hoje/vencido: o alvo inteiro fica pendente.
function reservaPorDiaTrabalhado(valorAlvo, diasRestantes, frequenciaTrabalho) {
  const valor = Math.max(0, numeroSeguro(valorAlvo));
  const dias = Math.floor(numeroSeguro(diasRestantes));
  if (valor <= 0) return { valorDia: 0, diasTrabalhoEstimados: 0, diasRestantes: dias };
  if (dias <= 0) return { valorDia: valor, diasTrabalhoEstimados: 1, diasRestantes: dias };
  const frequencia = numeroSeguro(frequenciaTrabalho);
  let diasTrabalho = frequencia > 0 ? Math.round(dias * frequencia) : dias;
  diasTrabalho = Math.max(1, diasTrabalho);
  return { valorDia: valor / diasTrabalho, diasTrabalhoEstimados: diasTrabalho, diasRestantes: dias };
}

// G9: alerta quando os gastos do mês passam do limite % do
// faturamento do mês OU da meta mensal (se definida).
// Sem faturamento, o percentual não dispara (sem divisão por 0).
function avaliarAlertaGastos(gastosMes, faturamentoMes, limitePercentual, metaMensal) {
  const gastos = Math.max(0, numeroSeguro(gastosMes));
  const faturamento = Math.max(0, numeroSeguro(faturamentoMes));
  const limiteBruto = numeroSeguro(limitePercentual);
  const limite = limiteBruto > 0 ? Math.min(100, limiteBruto) : 40;
  const meta = Math.max(0, numeroSeguro(metaMensal));
  const percentual = faturamento > 0 ? (gastos / faturamento) * 100 : 0;
  const estourouPercentual = faturamento > 0 && percentual > limite;
  const estourouMeta = meta > 0 && gastos > meta;
  return {
    dispara: estourouPercentual || estourouMeta,
    percentual,
    limite,
    estourouPercentual,
    estourouMeta
  };
}

// G5/G9: texto vindo do cadastro não quebra o HTML dos avisos.
function escaparHtmlG5(texto) {
  return String(texto ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/* =====================================================
   G4/G6: formulário de gasto
   ===================================================== */

// G4: litros e km só aparecem para combustível.
function atualizarCamposCombustivelGasto() {
  const categoria =
    document.getElementById("categoriaGasto")?.value;
  const campos =
    document.getElementById("camposCombustivelGasto");
  if (campos) {
    campos.style.display =
      categoria === "combustivel" ? "block" : "none";
  }
}

// G4/G6: ao trocar a categoria, mostra/esconde litros e km e
// volta o tipo para o padrão da categoria (o motorista pode
// trocar o tipo depois, antes de salvar).
function aoTrocarCategoriaGasto() {
  atualizarCamposCombustivelGasto();
  const categoria =
    document.getElementById("categoriaGasto")?.value;
  const campoTipo = document.getElementById("tipoGasto");
  if (campoTipo) campoTipo.value = tipoGastoPadrao(categoria);
}

// G10: lançamento automático das recorrências vencidas, com
// aviso simples. A proximaData do original avança no Firestore
// ANTES de criar as cópias, para um recarregamento não duplicar
// (se a criação falhar depois disso, aquela ocorrência se perde,
// mas nunca duplica). Só o gasto original gera cópias: a cópia
// nasce com recorrencia null. Trava de 24 ocorrências por gasto
// em cada carregamento (ver datasRecorrentesVencidas).
let processandoRecorrenciasGastos = false;

async function processarRecorrenciasGastos() {
  if (!usuarioAtual || processandoRecorrenciasGastos) return 0;
  processandoRecorrenciasGastos = true;
  let criados = 0;
  try {
    const hoje = chaveDataLocal(new Date());
    for (const gasto of [...gastosFirebase]) {
      if (
        gasto.recorrencia !== "semanal" &&
        gasto.recorrencia !== "mensal"
      ) {
        continue;
      }
      const { datas, novaProximaData } = datasRecorrentesVencidas(
        gasto.proximaData,
        gasto.recorrencia,
        hoje
      );
      if (datas.length === 0) continue;

      await updateDoc(doc(db, "gastos", gasto.id), {
        proximaData: novaProximaData
      });
      gasto.proximaData = novaProximaData;

      for (const dataOcorrencia of datas) {
        const novoGasto = {
          categoria: gasto.categoria,
          valor: numeroSeguro(gasto.valor),
          data: dataOcorrencia,
          descricao: gasto.descricao || "",
          // G6: a cópia mantém carro/pessoal do original.
          tipoGasto: tipoGastoDoGasto(gasto),
          // G4: litros/km do original não são copiados, senão o
          // mesmo km do painel entraria duas vezes na conta.
          litros: null,
          kmPainel: null,
          // G10: só o original continua gerando as próximas.
          recorrencia: null,
          proximaData: null,
          uid: usuarioAtual.uid,
          email: usuarioAtual.email,
          criadoEm: serverTimestamp()
        };
        const referencia =
          await addDoc(collection(db, "gastos"), novoGasto);
        gastosFirebase.push({ id: referencia.id, ...novoGasto });
        criados += 1;
      }
    }
    if (criados > 0) {
      alert(
        `🔁 ${criados} gasto(s) recorrente(s) lançado(s) automaticamente.`
      );
    }
  } catch (erro) {
    console.error("Erro ao lançar gastos recorrentes:", erro);
  } finally {
    processandoRecorrenciasGastos = false;
  }
  return criados;
}

function mudarPeriodoGastos(periodo) {

  periodoGastosAtual = periodo;

  document
    .querySelectorAll(
      ".periodo-gastos button"
    )
    .forEach(botao => {
      botao.classList.remove(
        "ativo-periodo"
      );
    });

  if (periodo === "mes") {
    document
      .getElementById(
        "btnPeriodoMes"
      )
      ?.classList.add(
        "ativo-periodo"
      );
  }

  if (periodo === "semana") {
    document
      .getElementById(
        "btnPeriodoSemana"
      )
      ?.classList.add(
        "ativo-periodo"
      );
  }

  if (periodo === "todos") {
    document
      .getElementById(
        "btnPeriodoTodos"
      )
      ?.classList.add(
        "ativo-periodo"
      );
  }

  atualizarGastos();
}
function abrirFormularioGasto() {
  let formulario = document.getElementById("formularioGasto");

  if (!formulario) return;

  let abrindo = formulario.style.display === "none";

  formulario.style.display = abrindo ? "block" : "none";

  // G2: ao abrir um gasto novo, a data já vem com hoje
  // (na edição, mantém a data do gasto editado).
  if (abrindo && !editandoGastoId) {
    let campoData = document.getElementById("dataGasto");
    if (campoData) campoData.value = chaveDataLocal(new Date());
  }

  // G4: ao abrir, litros e km aparecem só se for combustível.
  if (abrindo) atualizarCamposCombustivelGasto();
}

// G2: atalho de gasto rápido — abre o formulário com a categoria
// escolhida, data de hoje e foco no valor.
function gastoRapido(categoria) {
  let formulario = document.getElementById("formularioGasto");
  let campoCategoria = document.getElementById("categoriaGasto");
  let campoValor = document.getElementById("valorGasto");
  let campoData = document.getElementById("dataGasto");
  let campoDescricao = document.getElementById("descricaoGasto");

  if (!formulario) return;

  // É um gasto novo, não a edição de um existente.
  editandoGastoId = null;

  if (campoCategoria) campoCategoria.value = categoria;
  if (campoValor) campoValor.value = "";
  if (campoData) campoData.value = chaveDataLocal(new Date());
  if (campoDescricao) campoDescricao.value = "";

  // G4/G6/G10: gasto rápido começa limpo, com o tipo padrão da
  // categoria, sem recorrência e com litros/km conforme a categoria.
  let campoLitros = document.getElementById("litrosGasto");
  let campoKmPainel = document.getElementById("kmPainelGasto");
  let campoTipo = document.getElementById("tipoGasto");
  let campoRecorrencia = document.getElementById("recorrenciaGasto");
  if (campoLitros) campoLitros.value = "";
  if (campoKmPainel) campoKmPainel.value = "";
  if (campoTipo) campoTipo.value = tipoGastoPadrao(categoria);
  if (campoRecorrencia) campoRecorrencia.value = "";
  atualizarCamposCombustivelGasto();

  formulario.style.display = "block";
  formulario.scrollIntoView({ behavior: "smooth", block: "center" });

  if (campoValor) campoValor.focus();
}

async function salvarGasto() {

  if (!usuarioAtual) {
    alert("Faça login primeiro.");
    return;
  }

  let categoria =
    document.getElementById("categoriaGasto").value;

  let valor =
    Number(document.getElementById("valorGasto").value);

  let data =
    document.getElementById("dataGasto").value;

  let descricao =
    document.getElementById("descricaoGasto").value;

  // G6: tipo escolhido no formulário, com o padrão da categoria
  // como reserva se o campo não existir ou vier inválido.
  let tipoGasto =
    document.getElementById("tipoGasto")?.value;
  if (tipoGasto !== "carro" && tipoGasto !== "pessoal") {
    tipoGasto = tipoGastoPadrao(categoria);
  }

  // G4: litros e km do painel, opcionais e só para combustível.
  // Fora de combustível, salvam null para não sobrar valor antigo.
  let litros = null;
  let kmPainel = null;
  if (categoria === "combustivel") {
    let litrosTexto =
      document.getElementById("litrosGasto")?.value || "";
    let kmPainelTexto =
      document.getElementById("kmPainelGasto")?.value || "";
    litros = numeroOpcionalPositivo(litrosTexto);
    kmPainel = numeroOpcionalPositivo(kmPainelTexto);
    if (
      (litrosTexto !== "" && litros === null) ||
      (kmPainelTexto !== "" && kmPainel === null)
    ) {
      alert("Confira os litros e o km do painel: precisam ser maiores que zero, ou deixe em branco.");
      return;
    }
  }

  // G10: recorrência escolhida e a próxima data dela.
  let recorrencia =
    document.getElementById("recorrenciaGasto")?.value;
  if (recorrencia !== "semanal" && recorrencia !== "mensal") {
    recorrencia = null;
  }
  let proximaData = recorrencia
    ? proximaDataRecorrencia(data, recorrencia)
    : null;

  // G10: ao editar mantendo a mesma recorrência, a proximaData
  // já avançada é preservada, para não relançar ocorrência que
  // já foi criada. Mudar a recorrência recalcula pela data.
  if (editandoGastoId && recorrencia) {
    let gastoOriginal =
      gastosFirebase.find(item => item.id === editandoGastoId);
    if (
      gastoOriginal &&
      gastoOriginal.recorrencia === recorrencia &&
      gastoOriginal.proximaData
    ) {
      proximaData = gastoOriginal.proximaData;
    }
  }

  if (!valor || valor <= 0) {
    alert("Digite um valor válido");
    return;
  }

  // G2: data do gasto é obrigatória.
  if (!data) {
    alert("Informe a data do gasto.");
    return;
  }

  try {

    if (editandoGastoId) {

      await updateDoc(
        doc(db, "gastos", editandoGastoId),
        {
          categoria,
          valor,
          data,
          descricao,
          // G4/G6/G10: campos novos, todos opcionais.
          litros,
          kmPainel,
          tipoGasto,
          recorrencia,
          proximaData,
          atualizadoEm: serverTimestamp()
        }
      );

      editandoGastoId = null;

      alert("✏️ Gasto editado!");

    } else {

      await addDoc(
        collection(db, "gastos"),
        {
          categoria,
          valor,
          data,
          descricao,
          // G4/G6/G10: campos novos, todos opcionais.
          litros,
          kmPainel,
          tipoGasto,
          recorrencia,
          proximaData,
          uid: usuarioAtual.uid,
          email: usuarioAtual.email,
          criadoEm: serverTimestamp()
        }
      );

      alert("💰 Gasto salvo!");

    }

    limparFormularioGasto();

    await carregarGastosFirebase(true);

  } catch (erro) {

    console.error("Erro ao salvar gasto:", erro);

    alert("Erro ao salvar gasto.");
  }
}
function limparFormularioGasto() {
  document.getElementById("valorGasto").value = "";
  // G2: ao limpar, a data já volta preenchida com hoje.
  document.getElementById("dataGasto").value =
    chaveDataLocal(new Date());
  document.getElementById("descricaoGasto").value = "";

  // G4/G6/G10: limpa litros, km e recorrência e volta o tipo
  // para o padrão da categoria que ficou selecionada.
  let campoLitros = document.getElementById("litrosGasto");
  let campoKmPainel = document.getElementById("kmPainelGasto");
  let campoTipo = document.getElementById("tipoGasto");
  let campoRecorrencia = document.getElementById("recorrenciaGasto");
  if (campoLitros) campoLitros.value = "";
  if (campoKmPainel) campoKmPainel.value = "";
  if (campoRecorrencia) campoRecorrencia.value = "";
  if (campoTipo) {
    campoTipo.value = tipoGastoPadrao(
      document.getElementById("categoriaGasto")?.value
    );
  }
  atualizarCamposCombustivelGasto();

  let formulario = document.getElementById("formularioGasto");

  if (formulario) {
    formulario.style.display = "none";
  }
}

function editarGasto(id) {
  let gasto = gastosFirebase.find(item => item.id === id);

  if (!gasto) return;

  document.getElementById("categoriaGasto").value =
    gasto.categoria;

  document.getElementById("valorGasto").value =
    gasto.valor;

  document.getElementById("dataGasto").value =
    gasto.data || "";

  document.getElementById("descricaoGasto").value =
    gasto.descricao || "";

  // G4: carrega litros e km salvos (gasto antigo fica em branco).
  let campoLitros = document.getElementById("litrosGasto");
  let campoKmPainel = document.getElementById("kmPainelGasto");
  if (campoLitros) campoLitros.value = gasto.litros ?? "";
  if (campoKmPainel) campoKmPainel.value = gasto.kmPainel ?? "";
  atualizarCamposCombustivelGasto();

  // G6: carrega o tipo salvo, ou o padrão da categoria se antigo.
  let campoTipo = document.getElementById("tipoGasto");
  if (campoTipo) campoTipo.value = tipoGastoDoGasto(gasto);

  // G10: carrega a recorrência salva (dá para mudar ou cancelar).
  let campoRecorrencia = document.getElementById("recorrenciaGasto");
  if (campoRecorrencia) {
    campoRecorrencia.value =
      gasto.recorrencia === "semanal" || gasto.recorrencia === "mensal"
        ? gasto.recorrencia
        : "";
  }

  editandoGastoId = id;

  let formulario =
    document.getElementById("formularioGasto");

  if (formulario) {
    formulario.style.display = "block";
    // GH: editando a partir do histórico (que fica abaixo do
    // formulário), rola até o formulário para o motorista ver
    // que abriu — inclusive para colocar data em gasto antigo.
    formulario.scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
  }
}
async function excluirGasto(id) {
  if (!confirm("Deseja excluir este gasto?")) return;

  try {
    await deleteDoc(
      doc(db, "gastos", id)
    );

    await carregarGastosFirebase(true);

    alert("🗑️ Gasto excluído!");
  } catch (erro) {
    console.error("Erro ao excluir gasto:", erro);
    alert("Erro ao excluir gasto.");
  }
}
async function carregarGastosFirebase(forcarENXUGAR) {
  if (!usuarioAtual) return;
  // ENXUGAR: reaproveita a carga recente; salvar/editar/excluir
  // chama com forçar, então nunca mostra gasto velho.
  const registroENXUGAR = cargasENXUGAR.gastos;
  if (!forcarENXUGAR && cacheValidoENXUGAR(
      registroENXUGAR, usuarioAtual.uid, Date.now(),
      VALIDADE_CACHE_ENXUGAR)) {
    pedirAtualizacaoENXUGAR(["gastos", "avisos", "metricas"]);
    return;
  }
  if (!forcarENXUGAR && registroENXUGAR.promessa &&
      registroENXUGAR.uid === usuarioAtual.uid) {
    return registroENXUGAR.promessa;
  }
  registroENXUGAR.uid = usuarioAtual.uid;
  registroENXUGAR.promessa = (async () => {
  try {

    const consultaGastos = query(
      collection(db, "gastos"),
      where("uid", "==", usuarioAtual.uid)
    );

    const snapshot = await getDocs(
      consultaGastos
    );

    gastosFirebase = [];

    snapshot.forEach(docSnap => {

      const gasto = docSnap.data();

      gastosFirebase.push({
        id: docSnap.id,
        ...gasto
      });

    });

    // G10: lança as recorrências vencidas antes de desenhar a tela.
    await processarRecorrenciasGastos();

    registroENXUGAR.carregado = true;
    registroENXUGAR.em = Date.now();
    // ENXUGAR: desenha só telas abertas (gastos/home).
    pedirAtualizacaoENXUGAR(["gastos", "avisos", "metricas"]);

  } catch (erro) {

    console.error(
      "Erro ao carregar gastos:",
      erro
    );

  }
  })();
  try { await registroENXUGAR.promessa; }
  finally { registroENXUGAR.promessa = null; }
}

function abrirFormularioCustoFixo() {
  const formulario =
    document.getElementById("formularioCustoFixo");

  if (!formulario) return;

  formulario.style.display = "block";

  formulario.scrollIntoView({
    behavior: "smooth",
    block: "center"
  });
}


function fecharFormularioCustoFixo() {
  const formulario =
    document.getElementById("formularioCustoFixo");

  if (!formulario) return;

  formulario.style.display = "none";
}


window.abrirFormularioCustoFixo =
  abrirFormularioCustoFixo;

window.fecharFormularioCustoFixo =
  fecharFormularioCustoFixo;

 let custosFixosFirebase = [];
let custoFixoEditandoId = null;
// G5: reservas de manutenção futura (coleção reservasCarro).
let reservasCarroFirebase = [];
// G5/G9: última carga leve da home, para não recarregar à toa.
let ultimaCargaHomeG5G9 = { uid: "", em: 0, promessa: null };


async function carregarCustosFixos(forcarENXUGAR) {

  if (!usuarioAtual) return;
  const registroENXUGAR = cargasENXUGAR.custos;
  if (!forcarENXUGAR && cacheValidoENXUGAR(
      registroENXUGAR, usuarioAtual.uid, Date.now(),
      VALIDADE_CACHE_ENXUGAR)) {
    pedirAtualizacaoENXUGAR(["custos", "avisos"]);
    return;
  }
  if (!forcarENXUGAR && registroENXUGAR.promessa &&
      registroENXUGAR.uid === usuarioAtual.uid) {
    return registroENXUGAR.promessa;
  }
  registroENXUGAR.uid = usuarioAtual.uid;
  registroENXUGAR.promessa = (async () => {
  try {

    const consultaCustos = query(
      collection(db, "custosFixos"),
      where("uid", "==", usuarioAtual.uid)
    );

    const snapshot = await getDocs(
      consultaCustos
    );

    custosFixosFirebase = [];

    snapshot.forEach(docSnap => {

      const custo = docSnap.data();

      custosFixosFirebase.push({
        id: docSnap.id,
        ...custo
      });

    });

    registroENXUGAR.carregado = true;
    registroENXUGAR.em = Date.now();
    pedirAtualizacaoENXUGAR(["custos", "avisos"]);

  } catch (erro) {

    console.error(
      "Erro ao carregar custos fixos:",
      erro
    );

  }
  })();
  try { await registroENXUGAR.promessa; }
  finally { registroENXUGAR.promessa = null; }
}



/* =====================================================
   G5/G9: reserva do carro, avisos da home e config
   G5: separar dinheiro é só lembrança; custo fixo e
   reserva NÃO entram no lucro.
   ===================================================== */

// G5: aceita Timestamp do Firestore, {seconds}, Date ou texto.
function dataDeValorG5(valor) {
  if (!valor) return null;
  if (typeof valor.toDate === "function") {
    const d = valor.toDate();
    return isNaN(d) ? null : d;
  }
  if (typeof valor.seconds === "number") return new Date(valor.seconds * 1000);
  const d = new Date(valor);
  return isNaN(d) ? null : d;
}

// G5: início da estimativa do guardado. Com último pagamento
// (ultimoPagamentoEm, gravado ao confirmar), conta dele em
// diante — assim, ao confirmar, o guardado zera no novo ciclo.
// Sem pagamento anterior, usa o mais recente entre o cadastro
// (criadoEm) e 30 dias atrás (janela simples, documentada).
function chaveInicioGuardadoCustoG5(custo) {
  const ultimo = dataDeValorG5(custo && custo.ultimoPagamentoEm);
  if (ultimo) return chaveDataLocal(ultimo);
  const criado = dataDeValorG5(custo && custo.criadoEm);
  const janela = new Date();
  janela.setDate(janela.getDate() - 30);
  const inicio = criado && criado > janela ? criado : janela;
  return chaveDataLocal(inicio);
}

// G5: dias trabalhados (com faturamento) depois da data de
// início, até hoje. O próprio dia do pagamento não conta,
// para o guardado zerar ao confirmar o pagamento.
function diasTrabalhadosDesdeG5(chaveInicio) {
  if (!usuarioAtual || !chaveInicio) return 0;
  const hoje = chaveDataLocal(new Date());
  const dias = new Set();
  for (const corrida of corridasFirebase || []) {
    if (!corrida || !corrida.data) continue;
    if (corrida.uid !== usuarioAtual.uid && corrida.email !== usuarioAtual.email) continue;
    if (numeroSeguro(corrida.valor) <= 0) continue;
    if (corrida.data > chaveInicio && corrida.data <= hoje) dias.add(corrida.data);
  }
  return dias.size;
}

// G5: guardado estimado de um custo fixo pelo ritmo atual.
function guardadoDoCustoG5(custo, ritmo) {
  const valor = Math.max(0, numeroSeguro(custo && custo.valorPadrao));
  const valorDia = valorSepararHoje(valor, ritmo);
  const dias = diasTrabalhadosDesdeG5(chaveInicioGuardadoCustoG5(custo));
  return guardadoEstimado(valor, valorDia, dias);
}

// G9: meta/limite vêm da conta (doc usuarios, mesmo padrão da
// metaSemanal); localStorage é reserva/offline. Limite padrão 40%.
function configGastosG9() {
  const metaConta = dadosUsuario ? dadosUsuario.metaGastosMensal : undefined;
  const limiteConta = dadosUsuario ? dadosUsuario.limitePercentualGastos : undefined;
  const metaLocal = numeroSeguro(localStorage.getItem("metaGastosMMS"));
  const limiteLocal = numeroSeguro(localStorage.getItem("limitePercentualGastosMMS"));
  const meta = Number.isFinite(Number(metaConta)) && metaConta !== undefined && metaConta !== null
    ? Math.max(0, numeroSeguro(metaConta)) : Math.max(0, metaLocal);
  const limiteBruto = limiteConta !== undefined && limiteConta !== null
    ? numeroSeguro(limiteConta) : limiteLocal;
  const limite = limiteBruto > 0 ? Math.min(100, limiteBruto) : 40;
  return { metaMensal: meta, limitePercentual: limite };
}

// G9: na primeira leitura, migra a meta que só existia no
// localStorage para a conta, junto do limite percentual.
async function migrarConfigGastosG9() {
  if (!usuarioAtual || !dadosUsuario) return;
  if (dadosUsuario.metaGastosMensal !== undefined &&
      dadosUsuario.limitePercentualGastos !== undefined) return;
  const config = configGastosG9();
  try {
    await updateDoc(doc(db, "usuarios", usuarioAtual.uid), {
      metaGastosMensal: config.metaMensal,
      limitePercentualGastos: config.limitePercentual
    });
    dadosUsuario.metaGastosMensal = config.metaMensal;
    dadosUsuario.limitePercentualGastos = config.limitePercentual;
  } catch (erro) {
    // G9: sem rede, o localStorage continua valendo como reserva.
    console.error("Erro ao migrar meta de gastos para a conta:", erro);
  }
}

// G5: tocar no aviso de vencimento leva aos custos fixos.
function abrirCustosFixosHomeG5() {
  abrirTela("gastosTela");
  mudarSubabaGastos("fixos");
}

// G9: tocar no alerta de gastos leva à aba de gastos.
function abrirGastosHomeG9() {
  abrirTela("gastosTela");
  mudarSubabaGastos("gastos");
}

// G5/G9: avisos discretos da home; sem nada a avisar, some tudo.
function atualizarAvisosHome() {
  const caixa = document.getElementById("avisosHome");
  if (!caixa) return;
  if (!usuarioAtual) { caixa.style.display = "none"; caixa.innerHTML = ""; return; }
  const linhas = [];
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);

  // G5: custo fixo vencido ou vencendo em até 3 dias.
  for (const custo of custosFixosFirebase || []) {
    if (!custo || custo.ativo === false || !custo.proximoVencimento) continue;
    const venc = new Date(custo.proximoVencimento + "T00:00:00");
    if (isNaN(venc)) continue;
    const dias = Math.round((venc - hoje) / 86400000);
    if (dias > 3) continue;
    const quando = dias < 0
      ? `venceu há ${Math.abs(dias)} ${Math.abs(dias) === 1 ? "dia" : "dias"}`
      : dias === 0 ? "vence hoje"
      : `vence em ${dias} ${dias === 1 ? "dia" : "dias"}`;
    linhas.push(
      `<button type="button" class="aviso-home" onclick="abrirCustosFixosHomeG5()">` +
      `⚠️ ${escaparHtmlG5(custo.nome || "Custo fixo")} ${quando} (${formatarMoeda(custo.valorPadrao || 0)})</button>`
    );
  }

  // G9: gastos do mês acima do limite % ou da meta mensal.
  const mes = hoje.getMonth(), ano = hoje.getFullYear();
  const noMes = dataTexto => {
    if (!dataTexto) return false;
    const d = new Date(dataTexto + "T00:00:00");
    return !isNaN(d) && d.getMonth() === mes && d.getFullYear() === ano;
  };
  const gastosMes = (gastosFirebase || [])
    .filter(g => g && (!g.uid || g.uid === usuarioAtual.uid) && noMes(g.data))
    .reduce((soma, g) => soma + numeroSeguro(g.valor), 0);
  const faturamentoMes = (corridasFirebase || [])
    .filter(c => c && (c.uid === usuarioAtual.uid || c.email === usuarioAtual.email) && noMes(c.data))
    .reduce((soma, c) => soma + numeroSeguro(c.valor), 0);
  const config = configGastosG9();
  const alerta = avaliarAlertaGastos(gastosMes, faturamentoMes, config.limitePercentual, config.metaMensal);
  if (alerta.dispara) {
    const texto = alerta.estourouPercentual
      ? `⚠️ Seus gastos já são ${Math.round(alerta.percentual)}% do faturamento este mês.`
      : `⚠️ Seus gastos do mês (${formatarMoeda(gastosMes)}) passaram da meta de ${formatarMoeda(config.metaMensal)}.`;
    linhas.push(
      `<button type="button" class="aviso-home" onclick="abrirGastosHomeG9()">${texto}</button>`
    );
  }

  // INTEL item 11: gasto fora do padrão por categoria, aviso
  // leve (nunca bloqueia lançamento). No máximo 2 categorias.
  const foraPadrao = gastoForaPadraoINTEL(
    (gastosFirebase || []).filter(
      g => g && (!g.uid || g.uid === usuarioAtual.uid)
    ),
    hoje
  );
  for (const alertaGasto of foraPadrao.alertas.slice(0, 2)) {
    const nomeCategoria =
      NOMES_CATEGORIAS_GASTOS_GH[alertaGasto.categoria] ||
      alertaGasto.categoria;
    linhas.push(
      `<button type="button" class="aviso-home" onclick="abrirGastosHomeG9()">` +
      `🔎 ${escaparHtmlG5(nomeCategoria)} esta semana está ${alertaGasto.percentualAcima}% acima do seu normal ` +
      `(${formatarMoeda(alertaGasto.atual)} contra média de ${formatarMoeda(alertaGasto.mediaSemanal)}). Vale conferir.</button>`
    );
  }

  // GRUPOS item 15: dono avisado na Home; item 14: quem
  // aguarda vê o estado; item 13: convite do link.
  if (estadoGrupoGRUPOS.solicitacoesPendentes > 0) {
    linhas.push(
      '<button type="button" class="aviso-home" onclick="abrirGrupoHomeGRUPOS()">' +
      "👥 " + estadoGrupoGRUPOS.solicitacoesPendentes +
      (estadoGrupoGRUPOS.solicitacoesPendentes === 1
        ? " motorista quer"
        : " motoristas querem") +
      " entrar no seu grupo. Toca para ver.</button>"
    );
  }
  if (estadoGrupoGRUPOS.aguardandoGrupoNome) {
    linhas.push(
      '<button type="button" class="aviso-home" onclick="abrirGrupoHomeGRUPOS()">' +
      "⏳ Solicitação aguardando o dono do grupo " +
      escaparHtmlG5(estadoGrupoGRUPOS.aguardandoGrupoNome) +
      ".</button>"
    );
  }
  if (estadoGrupoGRUPOS.conviteCodigo && !estadoGrupoGRUPOS.grupoId) {
    linhas.push(
      '<button type="button" class="aviso-home" onclick="abrirGrupoHomeGRUPOS()">' +
      "🎉 Você foi convidado para um grupo no MMS. Toca para entrar.</button>"
    );
  }

  caixa.innerHTML = linhas.join("");
  caixa.style.display = linhas.length ? "flex" : "none";
}

// G5/G9: home carrega gastos e custos fixos de forma leve:
// no máximo uma carga por minuto por usuário (reabrir a home
// usa o que já está em memória e só redesenha os avisos).
function carregarDadosHomeG5G9() {
  if (!usuarioAtual) return;
  const agora = Date.now();
  if (ultimaCargaHomeG5G9.uid === usuarioAtual.uid &&
      agora - ultimaCargaHomeG5G9.em < 60000) {
    atualizarAvisosHome();
    return ultimaCargaHomeG5G9.promessa;
  }
  ultimaCargaHomeG5G9 = {
    uid: usuarioAtual.uid,
    em: agora,
    promessa: Promise.allSettled([carregarGastosFirebase(), carregarCustosFixos()])
      .then(() => atualizarAvisosHome())
  };
  return ultimaCargaHomeG5G9.promessa;
}

// G5: carrega as reservas de manutenção do usuário.
async function carregarReservasCarro(forcarENXUGAR) {
  if (!usuarioAtual) return;
  const registroENXUGAR = cargasENXUGAR.reservas;
  if (!forcarENXUGAR && cacheValidoENXUGAR(
      registroENXUGAR, usuarioAtual.uid, Date.now(),
      VALIDADE_CACHE_ENXUGAR)) {
    pedirAtualizacaoENXUGAR(["reservas"]);
    return;
  }
  if (!forcarENXUGAR && registroENXUGAR.promessa &&
      registroENXUGAR.uid === usuarioAtual.uid) {
    return registroENXUGAR.promessa;
  }
  registroENXUGAR.uid = usuarioAtual.uid;
  registroENXUGAR.promessa = (async () => {
  try {
    const snapshot = await getDocs(query(
      collection(db, "reservasCarro"),
      where("uid", "==", usuarioAtual.uid)
    ));
    reservasCarroFirebase = [];
    snapshot.forEach(docSnap => {
      reservasCarroFirebase.push({ id: docSnap.id, ...docSnap.data() });
    });
    registroENXUGAR.carregado = true;
    registroENXUGAR.em = Date.now();
    pedirAtualizacaoENXUGAR(["reservas"]);
  } catch (erro) {
    console.error("Erro ao carregar reservas do carro:", erro);
  }
  })();
  try { await registroENXUGAR.promessa; }
  finally { registroENXUGAR.promessa = null; }
}

// G5: desenha cada reserva com separar/dia, guardado e falta.
function atualizarReservasCarro() {
  const lista = document.getElementById("listaReservasCarro");
  if (!lista) return;
  if (!reservasCarroFirebase.length) {
    lista.innerHTML = `<p class="reserva-vazia">Nenhuma reserva ainda. Ex.: pneus, revisão, IPVA do ano que vem.</p>`;
    return;
  }
  const frequencia = calcularFrequenciaTrabalho30Dias();
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  lista.innerHTML = reservasCarroFirebase.map(reserva => {
    const valorAlvo = Math.max(0, numeroSeguro(reserva.valorAlvo));
    const prazo = reserva.prazo ? new Date(reserva.prazo + "T00:00:00") : null;
    const diasRestantes = prazo && !isNaN(prazo)
      ? Math.round((prazo - hoje) / 86400000) : 0;
    const ritmo = reservaPorDiaTrabalhado(valorAlvo, diasRestantes, frequencia);
    const criado = dataDeValorG5(reserva.criadoEm);
    const diasDesde = criado
      ? diasTrabalhadosDesdeG5(chaveDataLocal(criado)) : 0;
    const guardado = guardadoEstimado(valorAlvo, ritmo.valorDia, diasDesde);
    return `
      <div class="custo-fixo-item">
        <div class="custo-fixo-item-topo">
          <div class="custo-fixo-item-info">
            <strong>🐷 ${escaparHtmlG5(reserva.nome || "Reserva")}</strong>
            <div class="custo-fixo-detalhes">
              <small>🎯 ${formatarMoeda(valorAlvo)} até ${reserva.prazo ? formatarDataCustoFixo(reserva.prazo) : "sem prazo"}</small>
            </div>
          </div>
          <div class="custo-fixo-item-acoes">
            <button type="button" class="custo-fixo-btn-excluir"
              onclick="excluirReservaCarro('${reserva.id}')" title="Excluir reserva">🗑️</button>
          </div>
        </div>
        <div class="custo-fixo-ritmo">
          <span>🎯 Separar por dia trabalhado</span>
          <strong>${formatarMoeda(ritmo.valorDia)}/dia trabalhado</strong>
          <small>≈ ${ritmo.diasTrabalhoEstimados} ${ritmo.diasTrabalhoEstimados === 1 ? "dia de trabalho" : "dias de trabalho"} até o prazo</small>
        </div>
        <div class="reserva-guardado">
          <div class="reserva-barra"><div style="width:${guardado.percentual}%"></div></div>
          <small>Guardado (estimado): ${formatarMoeda(guardado.guardado)} de ${formatarMoeda(valorAlvo)} (${guardado.percentual}%) • faltam ${formatarMoeda(guardado.falta)}</small>
        </div>
      </div>`;
  }).join("");
}

// G5: cria reserva na coleção reservasCarro (mesmo padrão das
// outras coleções: uid, email e criadoEm).
async function salvarReservaCarro() {
  if (!usuarioAtual) { alert("Faça login primeiro."); return; }
  const nome = document.getElementById("nomeReservaCarro")?.value.trim() || "";
  const valorAlvo = numeroSeguro(document.getElementById("valorReservaCarro")?.value);
  const prazo = document.getElementById("prazoReservaCarro")?.value || "";
  if (!nome) { alert("Informe o nome da reserva (ex.: Pneus)."); return; }
  if (valorAlvo <= 0) { alert("Informe um valor-alvo válido."); return; }
  if (!prazo) { alert("Informe o prazo da reserva."); return; }
  try {
    await addDoc(collection(db, "reservasCarro"), {
      uid: usuarioAtual.uid,
      email: usuarioAtual.email,
      nome,
      valorAlvo,
      prazo,
      criadoEm: serverTimestamp()
    });
    document.getElementById("nomeReservaCarro").value = "";
    document.getElementById("valorReservaCarro").value = "";
    document.getElementById("prazoReservaCarro").value = "";
    await carregarReservasCarro(true);
    alert("✅ Reserva criada!");
  } catch (erro) {
    console.error("Erro ao salvar reserva:", erro);
    alert("Não foi possível salvar a reserva.");
  }
}

// G5: exclui uma reserva de manutenção.
async function excluirReservaCarro(id) {
  if (!confirm("Deseja excluir esta reserva?")) return;
  try {
    await deleteDoc(doc(db, "reservasCarro", id));
    await carregarReservasCarro(true);
  } catch (erro) {
    console.error("Erro ao excluir reserva:", erro);
    alert("Não foi possível excluir a reserva.");
  }
}

function obterStatusVencimentoCustoFixo(proximoVencimento) {

  if (!proximoVencimento) {
    return {
      classe: "vence-normal",
      texto: "Data não informada"
    };
  }

  const hoje = new Date();

  hoje.setHours(0, 0, 0, 0);

  const partes =
    proximoVencimento.split("-");

  const vencimento = new Date(
    Number(partes[0]),
    Number(partes[1]) - 1,
    Number(partes[2])
  );

  vencimento.setHours(0, 0, 0, 0);

  const diferencaMs =
    vencimento - hoje;

  const dias =
    Math.round(
      diferencaMs / 86400000
    );


  if (dias === 0) {
    return {
      classe: "vence-hoje",
      texto: "🔴 Vence hoje"
    };
  }


  if (dias > 0 && dias <= 3) {
    return {
      classe: "vence-proximo",
      texto:
        `🟡 Vence em ${dias} ${
          dias === 1 ? "dia" : "dias"
        }`
    };
  }


  if (dias > 3) {
    return {
      classe: "vence-normal",
      texto:
        `🟢 Vence em ${dias} dias`
    };
  }


  const diasAtrasado =
    Math.abs(dias);

  return {
    classe: "vencido",
    texto:
      `⚠️ Vencido há ${diasAtrasado} ${
        diasAtrasado === 1
          ? "dia"
          : "dias"
      }`
  };
}

function mudarSubabaGastos(aba) {

  const gastosParte1 =
    document.getElementById("conteudoGastosVariaveis");

  const gastosParte2 =
    document.getElementById("conteudoGastosVariaveisParte2");

  const custosFixos =
    document.getElementById("conteudoCustosFixos");

  const btnGastos =
    document.getElementById("btnSubabaGastos");

  const btnFixos =
    document.getElementById("btnSubabaFixos");


  if (
    !gastosParte1 ||
    !gastosParte2 ||
    !custosFixos
  ) {
    return;
  }


  const mostrarFixos =
    aba === "fixos";


  gastosParte1.style.display =
    mostrarFixos ? "none" : "block";

  gastosParte2.style.display =
    mostrarFixos ? "none" : "block";

  custosFixos.style.display =
    mostrarFixos ? "block" : "none";


  if (btnGastos) {
    btnGastos.classList.toggle(
      "ativa",
      !mostrarFixos
    );
  }

  if (btnFixos) {
    btnFixos.classList.toggle(
      "ativa",
      mostrarFixos
    );
  }


  // Fecha formulários ao trocar de aba
  const formularioGasto =
    document.getElementById("formularioGasto");

  const formularioCusto =
    document.getElementById("formularioCustoFixo");

  if (formularioGasto) {
    formularioGasto.style.display = "none";
  }

  if (formularioCusto) {
    formularioCusto.style.display = "none";
  }

}

function formatarDataCustoFixo(data) {
  if (!data) return "data não informada";

  const partes = data.split("-");

  if (partes.length !== 3) {
    return data;
  }

  const [ano, mes, dia] = partes;

  return `${dia}/${mes}/${ano}`;
}

// ENXUGAR: função morta calcularMediaDiariaFaturamento30Dias removida (sem nenhum uso).

function calcularMediaOperacional30Dias() {

  if (
    !Array.isArray(corridasFirebase) ||
    !Array.isArray(gastosFirebase) ||
    !usuarioAtual
  ) {
    return {
      mediaBruta: 0,
      mediaCombustivelPedagio: 0,
      mediaDisponivel: 0,
      diasTrabalhados: 0
    };
  }


  const hoje = new Date();
  hoje.setHours(23, 59, 59, 999);

  const inicioPeriodo = new Date(hoje);
  inicioPeriodo.setDate(
    inicioPeriodo.getDate() - 29
  );
  inicioPeriodo.setHours(0, 0, 0, 0);


  // =========================================
  // 1. DESCOBRE OS DIAS EM QUE HOUVE TRABALHO
  // =========================================

  const faturamentoPorDia = {};


  corridasFirebase.forEach(corrida => {

    if (
      corrida.uid !== usuarioAtual.uid ||
      !corrida.data
    ) {
      return;
    }


    const partes =
      corrida.data.split("-").map(Number);

    if (partes.length !== 3) return;


    const [ano, mes, dia] = partes;

    const dataCorrida =
      new Date(ano, mes - 1, dia);

    dataCorrida.setHours(12, 0, 0, 0);


    if (
      dataCorrida < inicioPeriodo ||
      dataCorrida > hoje
    ) {
      return;
    }


    const chaveDia =
      `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;


    if (!faturamentoPorDia[chaveDia]) {
      faturamentoPorDia[chaveDia] = 0;
    }


    faturamentoPorDia[chaveDia] +=
      Number(corrida.valor) || 0;

  });


  const diasTrabalhados =
    Object.keys(faturamentoPorDia)
      .filter(
        dia => faturamentoPorDia[dia] > 0
      );


  if (diasTrabalhados.length === 0) {

    return {
      mediaBruta: 0,
      mediaCombustivelPedagio: 0,
      mediaDisponivel: 0,
      diasTrabalhados: 0
    };

  }


  // =========================================
  // 2. FATURAMENTO TOTAL
  // =========================================

  const faturamentoTotal =
    diasTrabalhados.reduce(
      (total, dia) =>
        total + faturamentoPorDia[dia],
      0
    );


  // =========================================
  // 3. COMBUSTÍVEL + PEDÁGIO
  // =========================================

  let totalOperacional = 0;


  gastosFirebase.forEach(gasto => {

    if (
      gasto.uid !== usuarioAtual.uid ||
      !gasto.data
    ) {
      return;
    }


    if (
      gasto.categoria !== "combustivel" &&
      gasto.categoria !== "pedagio"
    ) {
      return;
    }


   // Considera combustível e pedágio
// registrados em qualquer dia dos
// últimos 30 dias, mesmo que naquele
// dia não tenha ocorrido corrida.

const partesGasto =
  gasto.data.split("-").map(Number);

if (partesGasto.length !== 3) {
  return;
}

const [
  anoGasto,
  mesGasto,
  diaGasto
] = partesGasto;

const dataGasto =
  new Date(
    anoGasto,
    mesGasto - 1,
    diaGasto
  );

dataGasto.setHours(12, 0, 0, 0);


if (
  dataGasto < inicioPeriodo ||
  dataGasto > hoje
) {
  return;
}


totalOperacional +=
  Number(gasto.valor) || 0;

  });


  // =========================================
  // 4. MÉDIAS
  // =========================================

 const quantidadeDias =
  diasTrabalhados.length;


// =========================================
// TEMPO DE HISTÓRICO DO MOTORISTA
// =========================================

// Os dias já estão no formato YYYY-MM-DD.
// Ordenamos para descobrir o primeiro dia
// com faturamento dentro da amostra.

const diasOrdenados =
  [...diasTrabalhados].sort();

const primeiroDiaTexto =
  diasOrdenados[0];

let diasDeHistorico = 0;


if (primeiroDiaTexto) {

  const [anoPrimeiro, mesPrimeiro, diaPrimeiro] =
    primeiroDiaTexto.split("-").map(Number);

  const primeiroDia =
    new Date(
      anoPrimeiro,
      mesPrimeiro - 1,
      diaPrimeiro
    );

  primeiroDia.setHours(0, 0, 0, 0);


  const hojeLocal =
    new Date();

  hojeLocal.setHours(0, 0, 0, 0);


  diasDeHistorico =
    Math.floor(
      (
        hojeLocal.getTime() -
        primeiroDia.getTime()
      ) /
      (1000 * 60 * 60 * 24)
    ) + 1;

}


// O MMS só avalia o ritmo depois
// de completar pelo menos 7 dias corridos.
const periodoMinimoAtingido =
  diasDeHistorico >= 7;


// =========================================
// MÉDIAS
// =========================================

const mediaBruta =
  faturamentoTotal /
  quantidadeDias;


const mediaCombustivelPedagio =
  totalOperacional /
  quantidadeDias;


const mediaDisponivel =
  Math.max(
    0,
    mediaBruta -
    mediaCombustivelPedagio
  );


return {
  mediaBruta,
  mediaCombustivelPedagio,
  mediaDisponivel,

  diasTrabalhados:
    quantidadeDias,

  diasDeHistorico,

  periodoMinimoAtingido
};

}
function calcularFrequenciaTrabalho30Dias() {

  if (
    !Array.isArray(corridasFirebase) ||
    !usuarioAtual
  ) {
    return 0;
  }

  const hoje = new Date();
  hoje.setHours(23, 59, 59, 999);

  const inicioPeriodo = new Date(hoje);

  inicioPeriodo.setDate(
    inicioPeriodo.getDate() - 29
  );

  inicioPeriodo.setHours(0, 0, 0, 0);


  const diasTrabalhados = new Set();


  corridasFirebase.forEach(corrida => {

    if (!corrida.data) return;


    // SOMENTE CORRIDAS DO USUÁRIO LOGADO
    if (
      corrida.uid &&
      corrida.uid !== usuarioAtual.uid
    ) {
      return;
    }


    const partes =
      corrida.data
        .split("-")
        .map(Number);

    if (partes.length !== 3) return;


    const [ano, mes, dia] = partes;

    const dataCorrida =
      new Date(
        ano,
        mes - 1,
        dia,
        12,
        0,
        0
      );


    if (
      dataCorrida < inicioPeriodo ||
      dataCorrida > hoje
    ) {
      return;
    }


    const valor =
      Number(corrida.valor) || 0;

    if (valor <= 0) return;


    const chaveDia =
      `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;


    diasTrabalhados.add(chaveDia);

  });


  const frequencia =
    diasTrabalhados.size / 30;




  return frequencia;

}
function calcularRitmoCustoFixo(custo) {

  const valor =
    Number(custo.valorPadrao) || 0;

  const vencimentoTexto =
    custo.proximoVencimento;

  if (!vencimentoTexto || valor <= 0) {
    return null;
  }


  // Trabalha com data LOCAL para evitar
  // diferença de fuso horário.
  const [ano, mes, dia] =
    vencimentoTexto.split("-").map(Number);

  const vencimento =
    new Date(ano, mes - 1, dia);

  const hoje = new Date();

  hoje.setHours(0, 0, 0, 0);
  vencimento.setHours(0, 0, 0, 0);


  const diferencaMs =
    vencimento.getTime() -
    hoje.getTime();

  const diasRestantes =
    Math.ceil(
      diferencaMs /
      (1000 * 60 * 60 * 24)
    );


  // ATRASADO
  if (diasRestantes < 0) {

    return {
      situacao: "atrasado",
      diasRestantes,
      diasTrabalhoEstimados: 0,
      valorDia: 0,
      texto:
        "Pagamento pendente após o vencimento"
    };

  }


  // VENCE HOJE
  if (diasRestantes === 0) {

    return {
      situacao: "hoje",
      diasRestantes: 0,
      diasTrabalhoEstimados: 1,
      valorDia: valor,
      texto:
        `${formatarMoeda(valor)} a cobrir hoje`
    };

  }


  // FREQUÊNCIA REAL DE TRABALHO
  const frequenciaTrabalho =
    calcularFrequenciaTrabalho30Dias();


  /*
    Estima quantos dias o motorista
    provavelmente trabalhará até o vencimento.

    Exemplo:
    14 dias restantes × 86,7%
    ≈ 12 dias de trabalho.
  */
  let diasTrabalhoEstimados =
    Math.round(
      diasRestantes *
      frequenciaTrabalho
    );


  // Se não houver histórico suficiente,
  // usa os dias corridos como fallback.
  if (frequenciaTrabalho <= 0) {
    diasTrabalhoEstimados =
      diasRestantes;
  }


  // Nunca permitir divisão por zero.
  diasTrabalhoEstimados =
    Math.max(
      1,
      diasTrabalhoEstimados
    );


  const valorDia =
    valor /
    diasTrabalhoEstimados;


  return {
    situacao: "futuro",
    diasRestantes,
    diasTrabalhoEstimados,
    frequenciaTrabalho,
    valorDia,

    texto:
      `${formatarMoeda(valorDia)}/dia trabalhado`
  };

}
function atualizarCardCustosFixos() {

  const lista =
    document.getElementById("listaCustosFixos");

  if (!lista) return;

const dadosOperacionais =
  calcularMediaOperacional30Dias();

const mediaDiariaFaturamento =
  dadosOperacionais.mediaDisponivel;

  const ativos = custosFixosFirebase.filter(
    custo => custo.ativo !== false
  );


  // NENHUM CUSTO FIXO
  if (ativos.length === 0) {

    lista.innerHTML = `
      <div class="custos-fixos-vazio">

        <span>📋</span>

        <strong>
          Nenhum custo fixo cadastrado
        </strong>

        <small>
          Cadastre seus compromissos para
          acompanhar o custo real do veículo.
        </small>

      </div>
    `;

    return;
  }


  /*
    ========================================
    RITMO GERAL DOS COMPROMISSOS
    ========================================

    Soma o valor diário necessário de todos
    os custos que ainda possuem vencimento
    futuro.

    Exemplo:
    Seguro = R$ 19,27/dia
    Parcela = R$ 162,00/dia

    Total = R$ 181,27/dia trabalhado
  */

  let ritmoGeralNecessario = 0;

  let quantidadeCustosNoRitmo = 0;

  // G5: "Separar hoje" soma TODOS os compromissos ativos,
  // incluindo vencidos e vencendo hoje (valor inteiro), que
  // antes sumiam do ritmo geral. Só lembrança, fora do lucro.
  let separarHojeTotal = 0;


  ativos.forEach(custo => {

    const ritmo =
      calcularRitmoCustoFixo(custo);


    if (
      ritmo &&
      ritmo.situacao === "futuro" &&
      ritmo.valorDia > 0
    ) {

      ritmoGeralNecessario +=
        ritmo.valorDia;

      quantidadeCustosNoRitmo++;

    }

    // G5: vencido/hoje entra com o valor inteiro pendente.
    separarHojeTotal += valorSepararHoje(
      custo.valorPadrao,
      ritmo
    );

  });


  /*
    COMPARA O RITMO GERAL NECESSÁRIO
    COM A MÉDIA REAL DO MOTORISTA
  */

  let statusRitmoGeral = null;


 if (
  ritmoGeralNecessario > 0 &&
  mediaDiariaFaturamento > 0 &&
  dadosOperacionais.periodoMinimoAtingido
) {

    const proporcao =
      mediaDiariaFaturamento /
      ritmoGeralNecessario;


    if (proporcao >= 1) {

      statusRitmoGeral = {
        classe: "suficiente",
        texto: "🟢 Ritmo geral suficiente"
      };

    } else if (proporcao >= 0.8) {

      statusRitmoGeral = {
        classe: "atencao",
        texto: "🟡 Próximo do ritmo necessário"
      };

    } else {

      statusRitmoGeral = {
        classe: "abaixo",
        texto: "🔴 Abaixo do ritmo necessário"
      };

    }

  }


  /*
    CARD DE RESUMO GERAL
  */

  let htmlRitmoGeral = "";


  if (separarHojeTotal > 0 || ritmoGeralNecessario > 0) {

    htmlRitmoGeral = `
      <div class="custo-fixo-ritmo-geral">

        <span class="ritmo-geral-titulo">
          🐷 Separar hoje (reserva do carro)
        </span>

        <strong>
          Separar hoje: ${formatarMoeda(separarHojeTotal)}
        </strong>

        <small>
          Soma de todos os compromissos ativos, incluindo
          vencidos e vencendo hoje. É só separar o dinheiro:
          não desconta do lucro.
        </small>

        ${
          ritmoGeralNecessario > 0
            ? `<span class="ritmo-geral-titulo">
                🎯 Ritmo geral dos compromissos futuros:
                ${formatarMoeda(ritmoGeralNecessario)}/dia trabalhado
              </span>`
            : ""
        }

        <small>
          ${quantidadeCustosNoRitmo}
          ${
            quantidadeCustosNoRitmo === 1
              ? "compromisso considerado"
              : "compromissos considerados"
          }
        </small>

        ${
          mediaDiariaFaturamento > 0
            ? `
              <div class="custo-fixo-media">

  <div class="ritmo-resumo-operacional">

    <span>
      📊 Faturamento médio
      <b>
        ${formatarMoeda(
          dadosOperacionais.mediaBruta
        )}/dia
      </b>
    </span>

    <span>
      ⛽ Combustível + pedágio
      <b>
        -${formatarMoeda(
          dadosOperacionais.mediaCombustivelPedagio
        )}/dia
      </b>
    </span>

    <span class="ritmo-disponivel">
      💰 Disponível para compromissos
      <b>
        ${formatarMoeda(
          dadosOperacionais.mediaDisponivel
        )}/dia
      </b>
    </span>

  </div>

 ${
  !dadosOperacionais.periodoMinimoAtingido
    ? `
      <small class="ritmo-status ritmo-aprendizado">
        🎓 MMS conhecendo seu ritmo
        <br>
        ${dadosOperacionais.diasDeHistorico}
        ${
          dadosOperacionais.diasDeHistorico === 1
            ? "dia de histórico"
            : "dias de histórico"
        }
        •
        ${dadosOperacionais.diasTrabalhados}
        ${
          dadosOperacionais.diasTrabalhados === 1
            ? "dia trabalhado"
            : "dias trabalhados"
        }
        <br>
        Complete sua primeira semana para liberar a análise de ritmo.
      </small>
    `
    : statusRitmoGeral
      ? `
        <small class="
          ritmo-status
          ritmo-${statusRitmoGeral.classe}
        ">
          ${statusRitmoGeral.texto}
        </small>
      `
      : ""
}

</div>
            `
            : ""
        }

      </div>
    `;

  }


  /*
    ========================================
    MONTA OS CUSTOS FIXOS INDIVIDUAIS
    ========================================
  */

  const htmlCustos = ativos.map(custo => {

    let icone = "📦";


    if (custo.tipo === "parcela") {
      icone = "🚗";
    }

    if (custo.tipo === "aluguel") {
      icone = "🔑";
    }

    if (custo.tipo === "seguro") {
      icone = "🛡️";
    }

    if (custo.tipo === "ipva") {
      icone = "🧾";
    }


    // INFORMAÇÃO DAS PARCELAS

    let textoParcela = "";


    if (
      custo.parcelaAtual &&
      custo.totalParcelas
    ) {

      textoParcela =
        `Parcela ${custo.parcelaAtual} de ${custo.totalParcelas}`;

    }


    // FREQUÊNCIA

    let textoFrequencia = "Mensal";


    if (custo.frequencia === "semanal") {
      textoFrequencia = "Semanal";
    }

    if (custo.frequencia === "anual") {
      textoFrequencia = "Anual";
    }

    if (custo.frequencia === "unico") {
      textoFrequencia = "Pagamento único";
    }


    // STATUS DO VENCIMENTO

    const statusVencimento =
      obterStatusVencimentoCustoFixo(
        custo.proximoVencimento
      );


    // RITMO INDIVIDUAL

    const ritmoCusto =
      calcularRitmoCustoFixo(custo);

    // G5: guardado estimado × quanto falta neste compromisso.
    const guardadoCusto =
      guardadoDoCustoG5(custo, ritmoCusto);


    return `
      <div class="custo-fixo-item">

        <div class="custo-fixo-item-topo">

          <div class="custo-fixo-item-info">

            <strong>
              ${icone} ${custo.nome}
            </strong>

            <div class="custo-fixo-detalhes">

              <small class="custo-fixo-frequencia">
                🔁 ${textoFrequencia}
              </small>

              ${
                textoParcela
                  ? `<small>${textoParcela}</small>`
                  : ""
              }

            </div>

          </div>


          <div class="custo-fixo-item-acoes">

            <button
              type="button"
              class="custo-fixo-btn-editar"
              onclick="editarCustoFixo('${custo.id}')"
              title="Editar custo fixo"
            >
              ✏️
            </button>

            <button
              type="button"
              class="custo-fixo-btn-excluir"
              onclick="excluirCustoFixo('${custo.id}')"
              title="Excluir custo fixo"
            >
              🗑️
            </button>

          </div>

        </div>


        <div class="custo-fixo-item-dados">

          <strong>
            ${formatarMoeda(
              custo.valorPadrao || 0
            )}
          </strong>


          <div class="custo-fixo-vencimento">

            <span>
              📅 Vence ${
                custo.proximoVencimento
                  ? formatarDataCustoFixo(
                      custo.proximoVencimento
                    )
                  : "data não informada"
              }
            </span>

            <small class="${statusVencimento.classe}">
              ${statusVencimento.texto}
            </small>

          </div>

        </div>


        ${
          ritmoCusto
            ? `
              <div class="
                custo-fixo-ritmo
                custo-fixo-ritmo-${ritmoCusto.situacao}
              ">

                <span>
                  🎯 Ritmo deste compromisso
                </span>

                <strong>
                  ${ritmoCusto.texto}
                </strong>

                ${
                  ritmoCusto.situacao === "futuro"
                    ? `
                      <small>
                        ≈ ${ritmoCusto.diasTrabalhoEstimados}
                        ${
                          ritmoCusto.diasTrabalhoEstimados === 1
                            ? "dia de trabalho"
                            : "dias de trabalho"
                        }
                        até o vencimento
                      </small>
                    `
                    : ""
                }

              </div>
            `
            : ""
        }


        <div class="reserva-guardado">
          <div class="reserva-barra">
            <div style="width:${guardadoCusto.percentual}%"></div>
          </div>
          <small>
            🐷 Guardado (estimado): ${formatarMoeda(guardadoCusto.guardado)}
            de ${formatarMoeda(custo.valorPadrao || 0)}
            (${guardadoCusto.percentual}%) • faltam ${formatarMoeda(guardadoCusto.falta)}
          </small>
        </div>

        <button
          type="button"
          class="btn-confirmar-custo-fixo"
          onclick="confirmarPagamentoCustoFixo('${custo.id}')"
        >
          ✅ Confirmar pagamento
        </button>

      </div>
    `;

  }).join("");


  /*
    PRIMEIRO O RESUMO GERAL,
    DEPOIS OS COMPROMISSOS
  */

  lista.innerHTML =
    htmlRitmoGeral +
    htmlCustos;

}
async function confirmarPagamentoCustoFixo(id) {

  if (!usuarioAtual) {
    alert("Faça login primeiro.");
    return;
  }

  const custo = custosFixosFirebase.find(
    item => item.id === id
  );

  if (!custo) {
    alert("Custo fixo não encontrado.");
    return;
  }

  if (!custo.proximoVencimento) {
    alert("Este custo não possui uma data de vencimento.");
    return;
  }


  // ==========================================
  // SITUAÇÃO DO VENCIMENTO
  // ==========================================

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  const dataVencimento = new Date(
    custo.proximoVencimento + "T00:00:00"
  );

  const diferencaMs =
    dataVencimento.getTime() - hoje.getTime();

  const diasParaVencer = Math.ceil(
    diferencaMs / (1000 * 60 * 60 * 24)
  );

  const estaVencido =
    diasParaVencer < 0;


  // ==========================================
  // PROTEÇÃO CONTRA PAGAMENTO MUITO ANTECIPADO
  // ==========================================

  if (diasParaVencer > 7) {

    const confirmarAntecipado = confirm(
      `⚠️ PAGAMENTO ANTECIPADO\n\n` +
      `Este custo vence somente em ${diasParaVencer} dias.\n\n` +
      `${custo.nome}\n` +
      `Vencimento: ${formatarDataCustoFixo(custo.proximoVencimento)}\n\n` +
      `Deseja realmente confirmar o pagamento antecipadamente?`
    );

    if (!confirmarAntecipado) {
      return;
    }
  }


  // ==========================================
  // VALOR ORIGINAL / VALOR REAL PAGO
  // ==========================================

  const valorOriginal =
    Number(custo.valorPadrao || 0);

  let valorPago =
    valorOriginal;


  // Se estiver atrasado, pergunta o valor real
  if (estaVencido) {

    const diasAtraso =
      Math.abs(diasParaVencer);

    const valorDigitado = prompt(
      `⚠️ PAGAMENTO ATRASADO\n\n` +
      `${custo.nome}\n` +
      `Vencido há ${diasAtraso} dia(s).\n\n` +
      `Valor original: ${formatarMoeda(valorOriginal)}\n\n` +
      `Informe o valor REAL pago, incluindo juros e multa:`,
      valorOriginal.toFixed(2).replace(".", ",")
    );

    // Cancelou
    if (valorDigitado === null) {
      return;
    }

  let valorNormalizado =
  valorDigitado
    .trim()
    .replace(/\s/g, "")
    .replace("R$", "");

// Se tiver vírgula, considera formato brasileiro:
// 1.527,43 → 1527.43
if (valorNormalizado.includes(",")) {

  valorNormalizado =
    valorNormalizado
      .replace(/\./g, "")
      .replace(",", ".");

}

valorPago =
  Number(valorNormalizado);

    if (
      !Number.isFinite(valorPago) ||
      valorPago <= 0
    ) {
      alert(
        "Digite um valor pago válido."
      );
      return;
    }
  }


  const jurosMulta =
    Math.max(
      0,
      valorPago - valorOriginal
    );

  const vencimentoPago =
    custo.proximoVencimento;


  // ==========================================
  // CONFIRMAÇÃO FINAL
  // ==========================================

  let mensagemConfirmacao =
    `Confirmar pagamento de ${formatarMoeda(valorPago)}?\n\n` +
    `${custo.nome}\n` +
    `Vencimento: ${formatarDataCustoFixo(vencimentoPago)}`;


  if (estaVencido && jurosMulta > 0) {

    mensagemConfirmacao +=
      `\n\nValor original: ${formatarMoeda(valorOriginal)}` +
      `\nJuros / multa: +${formatarMoeda(jurosMulta)}`;
  }


  const confirmar =
    confirm(mensagemConfirmacao);

  if (!confirmar) {
    return;
  }


  try {

    // ==============================
    // 1. REGISTRA O PAGAMENTO
    // ==============================

    await addDoc(
      collection(db, "pagamentosCustosFixos"),
      {
        uid: usuarioAtual.uid,
        email: usuarioAtual.email,

        custoFixoId: custo.id,

        tipo:
          custo.tipo || "outro",

        nome:
          custo.nome || "",

        // Mantemos "valor" para compatibilidade
        valor: valorPago,

        valorOriginal:
          valorOriginal,

        valorPago:
          valorPago,

        jurosMulta:
          jurosMulta,

        vencimento:
          vencimentoPago,

        estavaAtrasado:
          estaVencido,

        diasAtraso:
          estaVencido
            ? Math.abs(diasParaVencer)
            : 0,

        parcela:
          custo.parcelaAtual || null,

        totalParcelas:
          custo.totalParcelas || null,

        pagoEm:
          serverTimestamp()
      }
    );


   // ==============================
// 2. CALCULA PRÓXIMO VENCIMENTO
// ==============================

const frequencia =
  custo.frequencia || "mensal";

let novoVencimento = null;

const [anoTexto, mesTexto, diaTexto] =
  vencimentoPago.split("-");

const ano =
  Number(anoTexto);

const mes =
  Number(mesTexto);

const dia =
  Number(diaTexto);


// ==============================
// SEMANAL
// ==============================

if (frequencia === "semanal") {

  const data = new Date(
    ano,
    mes - 1,
    dia
  );

  data.setDate(
    data.getDate() + 7
  );

  novoVencimento = [
    data.getFullYear(),
    String(
      data.getMonth() + 1
    ).padStart(2, "0"),
    String(
      data.getDate()
    ).padStart(2, "0")
  ].join("-");

}


// ==============================
// MENSAL
// ==============================

else if (frequencia === "mensal") {

  const proximoMes =
    new Date(
      ano,
      mes,
      1
    );

  const novoAno =
    proximoMes.getFullYear();

  const novoMes =
    proximoMes.getMonth();

  const ultimoDia =
    new Date(
      novoAno,
      novoMes + 1,
      0
    ).getDate();

  const novoDia =
    Math.min(
      dia,
      ultimoDia
    );

  novoVencimento = [
    novoAno,
    String(
      novoMes + 1
    ).padStart(2, "0"),
    String(
      novoDia
    ).padStart(2, "0")
  ].join("-");

}


// ==============================
// ANUAL
// ==============================

else if (frequencia === "anual") {

  const novoAno =
    ano + 1;

  const ultimoDiaDoMes =
    new Date(
      novoAno,
      mes,
      0
    ).getDate();

  const novoDia =
    Math.min(
      dia,
      ultimoDiaDoMes
    );

  novoVencimento = [
    novoAno,
    String(mes).padStart(2, "0"),
    String(novoDia).padStart(2, "0")
  ].join("-");

}


// ==============================
// PAGAMENTO ÚNICO
// ==============================

else if (frequencia === "unico") {

  novoVencimento = null;

}


    // ==============================
    // 3. AVANÇA PARCELA
    // ==============================

    let novaParcela =
      custo.parcelaAtual || null;

    let continuaAtivo =
  frequencia !== "unico";


    if (
      custo.parcelaAtual &&
      custo.totalParcelas
    ) {

      if (
        custo.parcelaAtual >=
        custo.totalParcelas
      ) {

        continuaAtivo = false;

      } else {

        novaParcela =
          Number(custo.parcelaAtual) + 1;

      }

    }


    // ==============================
    // 4. ATUALIZA CUSTO FIXO
    // ==============================

    await updateDoc(
      doc(
        db,
        "custosFixos",
        id
      ),
      {
        parcelaAtual:
          novaParcela,

        proximoVencimento:
          novoVencimento,

        ativo:
          continuaAtivo,

        // G5: este carimbo zera o guardado estimado do item,
        // que recomeça a contar no novo ciclo.
        ultimoPagamentoEm:
          serverTimestamp(),

        atualizadoEm:
          serverTimestamp()
      }
    );


    // ==============================
    // 5. ATUALIZA A TELA
    // ==============================

    await carregarCustosFixos(true);

    // GH: o pagamento recém-confirmado já aparece no histórico.
    await carregarPagamentosCustosFixosGH(true);


    if (!continuaAtivo) {

      alert(
        `✅ Pagamento confirmado!\n\n` +
        `${custo.nome}\n` +
        `Valor pago: ${formatarMoeda(valorPago)}\n` +
        (
          jurosMulta > 0
            ? `Juros / multa: ${formatarMoeda(jurosMulta)}\n`
            : ""
        ) +
        `Última parcela concluída. 🎉`
      );

    } else {

      alert(
        `✅ Pagamento confirmado!\n\n` +
        `Valor pago: ${formatarMoeda(valorPago)}\n` +
        (
          jurosMulta > 0
            ? `Juros / multa: ${formatarMoeda(jurosMulta)}\n`
            : ""
        ) +
        `Próximo vencimento: ` +
        `${formatarDataCustoFixo(novoVencimento)}`
      );

    }


  } catch (erro) {

    console.error(
      "Erro ao confirmar pagamento:",
      erro
    );

    alert(
      "Não foi possível confirmar o pagamento."
    );

  }

}
async function excluirCustoFixo(id) {

  const confirmar = confirm(
    "Deseja excluir este custo fixo?"
  );

  if (!confirmar) return;

  try {

    await deleteDoc(
      doc(db, "custosFixos", id)
    );

    await carregarCustosFixos(true);

    alert("🗑️ Custo fixo excluído!");

  } catch (erro) {

    console.error(
      "Erro ao excluir custo fixo:",
      erro
    );

    alert(
      "Não foi possível excluir o custo fixo."
    );

  }
}


function editarCustoFixo(id) {

  const custo = custosFixosFirebase.find(
  item => item.id === id
);

if (!custo) return;

custoFixoEditandoId = id;


  document.getElementById("tipoCustoFixo").value =
    custo.tipo || "outro";

    document.getElementById("frequenciaCustoFixo").value =
  custo.frequencia || "mensal";

  document.getElementById("nomeCustoFixo").value =
    custo.nome || "";

  document.getElementById("valorCustoFixo").value =
    custo.valorPadrao || "";

  document.getElementById("vencimentoCustoFixo").value =
  custo.proximoVencimento || "";

  document.getElementById("parcelaAtualCustoFixo").value =
    custo.parcelaAtual || "";

  document.getElementById("totalParcelasCustoFixo").value =
    custo.totalParcelas || "";

  abrirFormularioCustoFixo();

  document
    .getElementById("formularioCustoFixo")
    ?.scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
}
  async function salvarCustoFixo() {

  if (!usuarioAtual) {
    alert("Faça login primeiro.");
    return;
  }

  const tipo =
    document.getElementById("tipoCustoFixo").value;

    const frequencia =
  document.getElementById("frequenciaCustoFixo").value;

  const nome =
    document.getElementById("nomeCustoFixo").value.trim();

  const valor =
    Number(document.getElementById("valorCustoFixo").value);

  const proximoVencimento =
  document.getElementById("vencimentoCustoFixo").value;

  const parcelaAtualInput =
    document.getElementById("parcelaAtualCustoFixo").value;

  const totalParcelasInput =
    document.getElementById("totalParcelasCustoFixo").value;


  if (!nome) {
    alert("Informe o nome ou descrição do custo.");
    return;
  }

  if (!valor || valor <= 0) {
    alert("Informe um valor válido.");
    return;
  }

 if (!proximoVencimento) {
  alert("Informe a data do próximo vencimento.");
  return;
}


  const parcelaAtual =
    parcelaAtualInput
      ? Number(parcelaAtualInput)
      : null;

  const totalParcelas =
    totalParcelasInput
      ? Number(totalParcelasInput)
      : null;


  if (
    parcelaAtual &&
    totalParcelas &&
    parcelaAtual > totalParcelas
  ) {
    alert("A próxima parcela não pode ser maior que o total.");
    return;
  }


  try {

    const dadosCusto = {
      uid: usuarioAtual.uid,
      email: usuarioAtual.email,

      tipo,
      frequencia,
      nome,

     valorPadrao: valor,
proximoVencimento,

parcelaAtual,
totalParcelas,

      ativo: true
    };


    // EDITANDO UM CUSTO EXISTENTE
    if (custoFixoEditandoId) {

      await updateDoc(
        doc(
          db,
          "custosFixos",
          custoFixoEditandoId
        ),
        {
          ...dadosCusto,
          atualizadoEm: serverTimestamp()
        }
      );

    } else {

      // CRIANDO UM NOVO CUSTO
      await addDoc(
        collection(db, "custosFixos"),
        {
          ...dadosCusto,
          criadoEm: serverTimestamp()
        }
      );

    }


    document.getElementById("nomeCustoFixo").value = "";
    document.getElementById("valorCustoFixo").value = "";
    document.getElementById("vencimentoCustoFixo").value = "";
    document.getElementById("parcelaAtualCustoFixo").value = "";
    document.getElementById("totalParcelasCustoFixo").value = "";


    const estavaEditando =
      custoFixoEditandoId !== null;

    custoFixoEditandoId = null;


    fecharFormularioCustoFixo();

    await carregarCustosFixos(true);


    if (estavaEditando) {
      alert("✅ Custo fixo atualizado!");
    } else {
      alert("✅ Custo fixo cadastrado!");
    }

  } catch (erro) {

    console.error(
      "Erro ao salvar custo fixo:",
      erro
    );

    alert(
      "Não foi possível salvar o custo fixo."
    );

  }
}
/* =====================================================
   GH: histórico de gastos completo e fácil de consultar
   Filtros próprios (período, categoria e busca), agrupado
   por dia do mais recente para o mais antigo. Pagamentos
   de custos fixos confirmados entram só para consulta:
   fora do total de gastos e fora do lucro (decisão do
   Andre). Nada aqui muda as contas do resumo.
   ===================================================== */

// GH: nomes das categorias (mesmos do resumo), com Multas (G7).
const NOMES_CATEGORIAS_GASTOS_GH = {
  combustivel: "⛽ Combustível",
  manutencao: "🔧 Manutenção",
  alimentacao: "🍔 Alimentação",
  lavagem: "🧽 Lavagem",
  pedagio: "🛣️ Pedágio",
  multas: "🚨 Multas",
  outros: "📦 Outros"
};

// GH: no máximo 200 itens desenhados por vez, para não travar
// o celular; os totais consideram todos os itens filtrados.
const LIMITE_ITENS_HISTORICO_GH = 200;

// GH: data utilizável vira "AAAA-MM-DD"; qualquer outra coisa
// vira null (grupo "Sem data"), sem quebrar a tela. Aceita o
// texto AAAA-MM-DD dos gastos e o Timestamp do Firestore
// (pagoEm dos pagamentos), além de {seconds}, Date e número.
function chaveDataValidaGH(valor) {
  if (valor === null || valor === undefined || valor === "") {
    return null;
  }

  if (typeof valor === "string") {
    const texto = valor.trim();
    const partes =
      texto.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/);
    if (!partes) return null;
    const ano = Number(partes[1]);
    const mes = Number(partes[2]);
    const dia = Number(partes[3]);
    const conferencia = new Date(Date.UTC(ano, mes - 1, dia));
    const valida =
      conferencia.getUTCFullYear() === ano &&
      conferencia.getUTCMonth() === mes - 1 &&
      conferencia.getUTCDate() === dia;
    return valida ? `${partes[1]}-${partes[2]}-${partes[3]}` : null;
  }

  let data = null;
  try {
    if (valor instanceof Date) {
      data = valor;
    } else if (typeof valor === "number") {
      data = new Date(valor);
    } else if (typeof valor.toDate === "function") {
      data = valor.toDate();
    } else if (
      valor.seconds !== null &&
      valor.seconds !== undefined &&
      Number.isFinite(Number(valor.seconds))
    ) {
      data = new Date(Number(valor.seconds) * 1000);
    }
  } catch (erro) {
    return null;
  }

  if (!data || isNaN(data)) return null;
  return chaveDataLocal(data);
}

// GH: busca simples, sem diferenciar maiúsculas nem acentos
// ("combustivel" acha "Combustível", "oleo" acha "óleo").
function normalizarTextoBuscaGH(texto) {
  return String(texto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

// GH: a data está no período do filtro? Semana é de segunda a
// domingo (igual ao resto do app). Sem data só aparece em
// "todos", para o gasto antigo não sumir da vista.
function dataNoPeriodoHistoricoGH(chaveData, periodo, hoje) {
  if (periodo === "todos") return true;
  if (!chaveData) return false;

  const referencia =
    hoje instanceof Date && !isNaN(hoje) ? hoje : new Date();

  if (periodo === "semana") {
    const inicio = new Date(
      referencia.getFullYear(),
      referencia.getMonth(),
      referencia.getDate()
    );
    const diaSemana = inicio.getDay();
    inicio.setDate(
      inicio.getDate() + (diaSemana === 0 ? -6 : 1 - diaSemana)
    );
    const fim = new Date(inicio);
    fim.setDate(inicio.getDate() + 6);
    return (
      chaveData >= chaveDataLocal(inicio) &&
      chaveData <= chaveDataLocal(fim)
    );
  }

  // GH: "mes" (e qualquer valor inesperado) é o mês atual.
  const mesAtual =
    referencia.getFullYear() + "-" +
    String(referencia.getMonth() + 1).padStart(2, "0");
  return chaveData.slice(0, 7) === mesAtual;
}

// GH: valor do pagamento de custo fixo. confirmarPagamento-
// CustoFixo grava valorPago e também valor (compatibilidade);
// usa o primeiro que for número válido, senão 0 (nunca NaN).
function valorPagamentoCustoFixoGH(pagamento) {
  const candidatos = [
    pagamento && pagamento.valorPago,
    pagamento && pagamento.valor
  ];
  for (const candidato of candidatos) {
    if (
      candidato !== null &&
      candidato !== undefined &&
      candidato !== "" &&
      Number.isFinite(Number(candidato))
    ) {
      return Number(candidato);
    }
  }
  return 0;
}

// GH: data em que o custo fixo foi pago. O campo gravado ao
// confirmar é pagoEm (Timestamp do servidor); documentos
// antigos sem pagoEm utilizável caem para o vencimento
// (AAAA-MM-DD) e, por último, data/criadoEm se existirem.
// Sem nenhuma data utilizável, o item vai para "Sem data" em
// "todos" (e fica fora de semana/mês, sem sumir de vez).
function dataPagamentoCustoFixoGH(pagamento) {
  if (!pagamento) return null;
  return (
    chaveDataValidaGH(pagamento.pagoEm) ||
    chaveDataValidaGH(pagamento.vencimento) ||
    chaveDataValidaGH(pagamento.data) ||
    chaveDataValidaGH(pagamento.criadoEm)
  );
}

// GH: monta o histórico filtrado e agrupado por dia (função
// pura, testável). Total de gastos e subtotal de custos fixos
// pagos são somados separados: fixo nunca entra no total de
// gastos. A exibição é limitada, os totais não.
function montarHistoricoGH(
  gastos,
  pagamentosCustosFixos,
  filtros,
  hoje,
  limiteItens
) {
  const periodo =
    filtros && ["semana", "mes", "todos"].includes(filtros.periodo)
      ? filtros.periodo
      : "mes";
  const categoriasValidas = [
    "todas",
    ...Object.keys(NOMES_CATEGORIAS_GASTOS_GH),
    "custosFixosPagos"
  ];
  const categoria =
    filtros && categoriasValidas.includes(filtros.categoria)
      ? filtros.categoria
      : "todas";
  const busca = normalizarTextoBuscaGH(filtros && filtros.busca);
  const limite =
    Number.isFinite(Number(limiteItens)) && Number(limiteItens) > 0
      ? Math.floor(Number(limiteItens))
      : LIMITE_ITENS_HISTORICO_GH;

  const itens = [];

  if (categoria !== "custosFixosPagos") {
    for (const gasto of gastos || []) {
      if (!gasto || typeof gasto !== "object") continue;
      // GH: categoria desconhecida cai em "outros" (igual ao A7).
      const categoriaGasto =
        NOMES_CATEGORIAS_GASTOS_GH[gasto.categoria] !== undefined
          ? gasto.categoria
          : "outros";
      if (categoria !== "todas" && categoria !== categoriaGasto) {
        continue;
      }
      const data = chaveDataValidaGH(gasto.data);
      if (!dataNoPeriodoHistoricoGH(data, periodo, hoje)) continue;
      if (busca) {
        const textoBusca = normalizarTextoBuscaGH(
          `${gasto.descricao || ""} ` +
          `${NOMES_CATEGORIAS_GASTOS_GH[categoriaGasto]} ` +
          `${gasto.categoria || ""}`
        );
        if (!textoBusca.includes(busca)) continue;
      }
      itens.push({
        tipoItem: "gasto",
        id: gasto.id || "",
        data,
        valor: numeroSeguro(gasto.valor),
        categoria: categoriaGasto,
        gasto
      });
    }
  }

  if (categoria === "todas" || categoria === "custosFixosPagos") {
    for (const pagamento of pagamentosCustosFixos || []) {
      if (!pagamento || typeof pagamento !== "object") continue;
      const data = dataPagamentoCustoFixoGH(pagamento);
      if (!dataNoPeriodoHistoricoGH(data, periodo, hoje)) continue;
      if (busca) {
        const textoBusca = normalizarTextoBuscaGH(
          `${pagamento.nome || ""} ${pagamento.tipo || ""} ` +
          "custo fixo pago"
        );
        if (!textoBusca.includes(busca)) continue;
      }
      itens.push({
        tipoItem: "custoFixoPago",
        id: pagamento.id || "",
        data,
        valor: valorPagamentoCustoFixoGH(pagamento),
        nome: String(pagamento.nome || "").trim() || "Custo fixo",
        pagamento
      });
    }
  }

  let totalGastos = 0;
  let totalFixosPagos = 0;
  const porDia = new Map();
  for (const item of itens) {
    if (item.tipoItem === "custoFixoPago") {
      totalFixosPagos += item.valor;
    } else {
      totalGastos += item.valor;
    }
    const chave = item.data || "sem-data";
    if (!porDia.has(chave)) porDia.set(chave, []);
    porDia.get(chave).push(item);
  }

  // GH: dia mais recente primeiro; "Sem data" sempre no fim.
  const chavesOrdenadas = [...porDia.keys()].sort((a, b) => {
    if (a === "sem-data") return 1;
    if (b === "sem-data") return -1;
    return a < b ? 1 : a > b ? -1 : 0;
  });

  let restante = limite;
  let itensExibidos = 0;
  const grupos = [];
  for (const chave of chavesOrdenadas) {
    const itensDia = porDia.get(chave);
    const totalGastosDia = itensDia
      .filter(item => item.tipoItem === "gasto")
      .reduce((soma, item) => soma + item.valor, 0);
    const totalFixosPagosDia = itensDia
      .filter(item => item.tipoItem === "custoFixoPago")
      .reduce((soma, item) => soma + item.valor, 0);
    const visiveis = itensDia.slice(0, Math.max(0, restante));
    restante -= visiveis.length;
    itensExibidos += visiveis.length;
    if (visiveis.length > 0) {
      grupos.push({
        data: chave === "sem-data" ? null : chave,
        itens: visiveis,
        totalGastosDia,
        totalFixosPagosDia
      });
    }
  }

  return {
    periodo,
    categoria,
    busca,
    grupos,
    totalGastos,
    totalFixosPagos,
    totalItens: itens.length,
    itensExibidos,
    truncado: itens.length > itensExibidos
  };
}

// GH: carrega os pagamentos de custos fixos do usuário (query
// por uid, mesmo padrão de gastos e custosFixos). Documento
// antigo sem uid não vem nessa consulta — de propósito, para
// nunca mostrar pagamento de outra conta — e sem data
// utilizável ele aparece em "Sem data" no filtro "todos".
async function carregarPagamentosCustosFixosGH(forcarENXUGAR) {
  if (!usuarioAtual) return;
  const registroENXUGAR = cargasENXUGAR.pagamentos;
  if (!forcarENXUGAR && cacheValidoENXUGAR(
      registroENXUGAR, usuarioAtual.uid, Date.now(),
      VALIDADE_CACHE_ENXUGAR)) {
    pedirAtualizacaoENXUGAR(["pagamentos"]);
    return;
  }
  if (!forcarENXUGAR && registroENXUGAR.promessa &&
      registroENXUGAR.uid === usuarioAtual.uid) {
    return registroENXUGAR.promessa;
  }
  registroENXUGAR.uid = usuarioAtual.uid;
  registroENXUGAR.promessa = (async () => {

  const uid = usuarioAtual.uid;
  const minhaCarga = ++cargaPagamentosCustosFixosGH;

  try {
    const consultaPagamentos = query(
      collection(db, "pagamentosCustosFixos"),
      where("uid", "==", uid)
    );
    const snapshot = await getDocs(consultaPagamentos);

    // GH: trocou de conta (ou outra carga venceu) no caminho:
    // descarta esta resposta para não misturar contas.
    if (
      minhaCarga !== cargaPagamentosCustosFixosGH ||
      !usuarioAtual ||
      usuarioAtual.uid !== uid
    ) {
      return;
    }

    pagamentosCustosFixosFirebaseGH = [];
    snapshot.forEach(docSnap => {
      pagamentosCustosFixosFirebaseGH.push({
        id: docSnap.id,
        ...docSnap.data()
      });
    });
    pagamentosCustosFixosUidGH = uid;
    registroENXUGAR.carregado = true;
    registroENXUGAR.em = Date.now();
  } catch (erro) {
    console.error(
      "Erro ao carregar pagamentos de custos fixos do histórico:",
      erro
    );
    // GH: sem rede, o histórico de gastos continua; só não
    // mostra pagamento que seja de outra conta.
    if (pagamentosCustosFixosUidGH !== uid) {
      pagamentosCustosFixosFirebaseGH = [];
      pagamentosCustosFixosUidGH = uid;
    }
  }

  // GH: redesenha só o histórico; resumo e lucro não mudam.
  pedirAtualizacaoENXUGAR(["pagamentos"]);
  })();
  try { await registroENXUGAR.promessa; }
  finally { registroENXUGAR.promessa = null; }
}

// GH: lê os filtros da tela e redesenha só o histórico, sem
// tocar no período do resumo (atualizarGastos não é chamado).
function aplicarFiltroHistoricoGH() {
  const periodo =
    document.getElementById("historicoPeriodoGH")?.value;
  const categoria =
    document.getElementById("historicoCategoriaGH")?.value;
  const busca =
    document.getElementById("historicoBuscaGH")?.value || "";

  filtroHistoricoGH = {
    periodo: ["semana", "mes", "todos"].includes(periodo)
      ? periodo
      : "mes",
    categoria:
      categoria === "todas" ||
      categoria === "custosFixosPagos" ||
      NOMES_CATEGORIAS_GASTOS_GH[categoria] !== undefined
        ? categoria
        : "todas",
    busca: String(busca)
  };

  renderizarHistoricoGastosGH();
}

// GH: linha de um gasto no histórico, com os selos que já
// existiam (pessoal, recorrente, litros/km) e editar/excluir
// reaproveitando editarGasto/excluirGasto.
function itemGastoHistoricoGH(item) {
  const gasto = item.gasto;
  const nomeCategoria =
    NOMES_CATEGORIAS_GASTOS_GH[item.categoria] || item.categoria;
  const litros = numeroOpcionalPositivo(gasto.litros);
  const kmPainel = numeroOpcionalPositivo(gasto.kmPainel);

  return `
  <div class="gasto-dia-item">
    <div class="gasto-dia-info">
      <strong>${nomeCategoria}</strong>
      <small>${
        gasto.descricao
          ? escaparHtmlG5(gasto.descricao)
          : "Sem descrição"
      }</small>
      ${
        litros !== null || kmPainel !== null
          ? `<small>${[
              litros !== null
                ? `⛽ ${litros.toLocaleString("pt-BR")} l`
                : "",
              kmPainel !== null
                ? `🛣️ ${kmPainel.toLocaleString("pt-BR")} km`
                : ""
            ].filter(Boolean).join(" • ")}</small>`
          : ""
      }
      ${
        tipoGastoDoGasto(gasto) === "pessoal"
          ? `<small>👤 Pessoal</small>`
          : ""
      }
      ${
        gasto.recorrencia === "semanal" ||
        gasto.recorrencia === "mensal"
          ? `<small>🔁 ${gasto.recorrencia}</small>`
          : ""
      }
      ${
        item.data
          ? ""
          : `<small>⚠️ Sem data — toque em ✏️ para colocar a data</small>`
      }
    </div>

    <div class="gasto-dia-direita">
      <span class="gasto-dia-valor">
        ${formatarMoeda(item.valor)}
      </span>

      <div class="gasto-dia-acoes">
        <button
          type="button"
          class="gasto-btn-editar"
          onclick="editarGasto('${escaparHtmlG5(item.id)}')"
          title="Editar gasto"
        >
          ✏️
        </button>

        <button
          type="button"
          class="gasto-btn-excluir"
          onclick="excluirGasto('${escaparHtmlG5(item.id)}')"
          title="Excluir gasto"
        >
          🗑️
        </button>
      </div>
    </div>
  </div>
`;
}

// GH: linha de um custo fixo pago, só para consulta: sem
// editar/excluir e fora do total de gastos e do lucro.
function itemCustoFixoPagoHistoricoGH(item) {
  const pagamento = item.pagamento;
  const vencimento = chaveDataValidaGH(pagamento.vencimento);
  const detalhes = [];

  if (vencimento && vencimento !== item.data) {
    detalhes.push(`Vencimento: ${formatarData(vencimento)}`);
  }
  if (pagamento.parcela && pagamento.totalParcelas) {
    detalhes.push(
      `Parcela ${escaparHtmlG5(pagamento.parcela)} de ` +
      `${escaparHtmlG5(pagamento.totalParcelas)}`
    );
  } else if (pagamento.parcela) {
    detalhes.push(`Parcela ${escaparHtmlG5(pagamento.parcela)}`);
  }
  if (numeroSeguro(pagamento.jurosMulta) > 0) {
    detalhes.push(
      `Juros/multa: ${formatarMoeda(pagamento.jurosMulta)}`
    );
  }

  return `
  <div class="gasto-dia-item historico-item-fixo-gh">
    <div class="gasto-dia-info">
      <strong>📌 Custo fixo pago</strong>
      <small>${escaparHtmlG5(item.nome)}</small>
      ${
        detalhes.length > 0
          ? `<small>${detalhes.join(" • ")}</small>`
          : ""
      }
      ${
        item.data
          ? ""
          : `<small>⚠️ Sem data de pagamento registrada</small>`
      }
    </div>

    <div class="gasto-dia-direita">
      <span class="gasto-dia-valor">
        ${formatarMoeda(item.valor)}
      </span>
      <small class="historico-so-consulta-gh">só consulta</small>
    </div>
  </div>
`;
}

// GH: desenha o histórico com os filtros atuais. É chamado
// pelo atualizarGastos (salvar/editar/excluir gasto já
// recarrega e redesenha) e ao confirmar pagamento de custo
// fixo, então o histórico sempre acompanha os dados.
function renderizarHistoricoGastosGH() {
  const lista = document.getElementById("listaGastos");
  if (!lista) return;

  // GH: pagamento só entra se a lista carregada for desta conta.
  const pagamentos =
    usuarioAtual &&
    pagamentosCustosFixosUidGH === usuarioAtual.uid
      ? pagamentosCustosFixosFirebaseGH
      : [];

  const historico = montarHistoricoGH(
    gastosFirebase || [],
    pagamentos,
    filtroHistoricoGH,
    new Date()
  );

  const resumo = document.getElementById("historicoResumoGH");
  if (resumo) {
    resumo.innerHTML = `
      <div class="historico-total-gh">
        <span>Total de gastos no período filtrado</span>
        <strong>${formatarMoeda(historico.totalGastos)}</strong>
      </div>
      <p class="historico-subtotal-fixos-gh">
        📌 Custos fixos pagos no período:
        ${formatarMoeda(historico.totalFixosPagos)}
        (só consulta, não entra no lucro)
      </p>
      <small>
        ${historico.totalItens}
        ${historico.totalItens === 1 ? "item encontrado" : "itens encontrados"}
        com os filtros atuais.
      </small>
    `;
  }

  if (historico.totalItens === 0) {
    lista.innerHTML = `
      <p class="historico-vazio-gh">
        🔎 Nada encontrado com esses filtros.
        <small>
          Tente outro período, outra categoria ou limpe a busca.
          Gastos antigos sem data aparecem no período “Todos”.
        </small>
      </p>
    `;
    return;
  }

  lista.innerHTML = historico.grupos.map(grupo => {
    const itensDia = grupo.itens.map(item =>
      item.tipoItem === "custoFixoPago"
        ? itemCustoFixoPagoHistoricoGH(item)
        : itemGastoHistoricoGH(item)
    ).join("");

    return `
      <div class="gasto-dia-card">
        <div class="gasto-dia-topo">
          <div>
            <small>${grupo.data ? "📅 DIA" : "🗓️ SEM DATA"}</small>
            <strong>
              ${grupo.data ? formatarData(grupo.data) : "Sem data"}
            </strong>
          </div>

          <div class="gasto-dia-total">
            <small>${grupo.data ? "Total do dia" : "Total (gastos)"}</small>
            <strong>${formatarMoeda(grupo.totalGastosDia)}</strong>
            ${
              grupo.totalFixosPagosDia > 0
                ? `<small class="historico-fixos-dia-gh">
                     📌 fixos pagos:
                     ${formatarMoeda(grupo.totalFixosPagosDia)}
                     (só consulta)
                   </small>`
                : ""
            }
          </div>
        </div>

        <div class="gasto-dia-lista">
          ${itensDia}
        </div>
      </div>
    `;
  }).join("");

  if (historico.truncado) {
    lista.innerHTML += `
      <p class="historico-aviso-gh">
        Mostrando ${historico.itensExibidos} de
        ${historico.totalItens} itens. Use os filtros para ver
        os demais. Os totais acima consideram todos os itens
        filtrados.
      </p>
    `;
  }
}

function atualizarGastos() {
  let gastos = gastosFirebase || [];

  let periodo =periodoGastosAtual || "mes";

  let hoje = new Date();
  let mesAtual = hoje.getMonth();
  let anoAtual = hoje.getFullYear();

  let gastosFiltrados = gastos.filter(gasto => {
    if (periodo === "todos") return true;

    if (!gasto.data) return false;

    let dataGasto = new Date(gasto.data + "T00:00:00");

    if (periodo === "semana") {
      return estaNaSemanaAtual(gasto.data);
    }

    if (periodo === "mes") {
      return (
        dataGasto.getMonth() === mesAtual &&
        dataGasto.getFullYear() === anoAtual
      );
    }

    return true;
  });
 

// G7: categoria Multas incluída nos totais e nos nomes.
let totais = {
  combustivel: 0,
  manutencao: 0,
  alimentacao: 0,
  lavagem: 0,
  pedagio: 0,
  multas: 0,
  outros: 0
};

// GH: mesmos nomes do histórico, numa fonte só.
const nomesCategoriasGastos = NOMES_CATEGORIAS_GASTOS_GH;

  gastosFiltrados.forEach(gasto => {
    // A7: categoria desconhecida entra em "outros", nada some.
    let categoria =
      totais[gasto.categoria] !== undefined
        ? gasto.categoria
        : "outros";
    totais[categoria] += numeroSeguro(gasto.valor);
  });

 // A7: total direto da lista de gastos do período.
 let totalGastos =
  gastosFiltrados.reduce(
    (soma, gasto) => soma + numeroSeguro(gasto.valor),
    0
  );

    let rankingCategorias = Object.entries(totais)
  .map(([categoria, valor]) => {
    let nome =
  nomesCategoriasGastos[categoria] ||
  categoria;
    let percentual =
      totalGastos > 0
        ? Math.round((valor / totalGastos) * 100)
        : 0;

    return {
      nome,
      valor,
      percentual
    };
  })
  .sort((a, b) => b.valor - a.valor);
let maiorValor = 0;
let maiorCategoria = "Nenhum";
  Object.entries(totais).forEach(
  ([categoria, valor]) => {

    if (valor > maiorValor) {

      maiorValor = valor;

      maiorCategoria =
        nomesCategoriasGastos[categoria] ||
        categoria;
    }

  }
);

 


  let rankingCategoriasGastos =document.getElementById("rankingCategoriasGastos");
  // G7: elemento opcional do total de multas (protegido se não existir).
  let gastoTotal = document.getElementById("gastoTotal");
  let gastoFaturamento = document.getElementById("gastoFaturamento");
  let gastoLucro = document.getElementById("gastoLucro");
  let gastoPercentualTexto = document.getElementById("gastoPercentualTexto");
  let lucroPercentualSelo =document.getElementById("lucroPercentualSelo");
  let insightEconomia =document.getElementById("insightEconomia");

  if (gastoTotal) gastoTotal.innerText = formatarMoeda(totalGastos);
  if (rankingCategoriasGastos) {
  rankingCategoriasGastos.innerHTML = "";

  rankingCategorias.forEach((item, index) => {
    let medalha = "🏅";

    if (index === 0) medalha = "🥇";
    if (index === 1) medalha = "🥈";
    if (index === 2) medalha = "🥉";

    rankingCategoriasGastos.innerHTML += `
      <li class="ranking-categoria-item">
        <div class="ranking-categoria-topo">
          <strong>${medalha} ${item.nome}</strong>
          <span>${formatarMoeda(item.valor)}</span>
        </div>

        <div class="barra-ranking-categoria">
          <div style="width:${item.percentual}%"></div>
        </div>

        <small>${item.percentual}% dos gastos</small>
      </li>
    `;
  });
}

  let corridasFiltradas = corridasFirebase.filter(item => {
    if (
      !usuarioAtual ||
      (
        item.uid !== usuarioAtual.uid &&
        item.email !== usuarioAtual.email
      )
    ) {
      return false;
    }

    if (periodo === "todos") return true;

    if (!item.data) return false;

    let dataCorrida = new Date(item.data + "T00:00:00");

    if (periodo === "semana") {
      return estaNaSemanaAtual(item.data);
    }

    if (periodo === "mes") {
      return (
        dataCorrida.getMonth() === mesAtual &&
        dataCorrida.getFullYear() === anoAtual
      );
    }

    return true;
  });

  let faturamentoPeriodo = corridasFiltradas.reduce(
    (soma, item) => soma + Number(item.valor || 0),
    0
  );

  let lucroLiquido = faturamentoPeriodo - totalGastos;

  let percentualGastos = 0;

  if (faturamentoPeriodo > 0) {
    percentualGastos = Math.round(
      (totalGastos / faturamentoPeriodo) * 100
    );
  }
  if (insightEconomia) {
  if (totalGastos <= 0 || maiorValor <= 0) {
    insightEconomia.innerText =
      "Cadastre seus gastos para receber sugestões de economia.";
  } else {
    let economia10 =
      maiorValor * 0.10;

let percentualCategoria =
  Math.round((maiorValor / totalGastos) * 100);

insightEconomia.innerHTML =
`
<div class="economia-item">
  <span class="economia-icone">⛽</span>

  <div>
    <strong>Maior gasto: ${maiorCategoria}</strong>
    <p>
      Representa ${percentualCategoria}% dos seus gastos.
    </p>
  </div>
</div>

<div class="economia-item">
  <span class="economia-icone">💰</span>

  <div>
    <strong>Economia possível</strong>
    <p>
      Reduzindo 10%, você economiza
      ${formatarMoeda(economia10)}.
    </p>
  </div>
</div>

<div class="economia-item">
  <span class="economia-icone">📈</span>

  <div>
    <strong>Dica MMS</strong>
    <p>
      Pequenas reduções recorrentes geram mais lucro no fim do mês.
    </p>
  </div>
</div>
`;
  }
}

  if (gastoFaturamento) {
    gastoFaturamento.innerText =
      formatarMoeda(faturamentoPeriodo);
  }

  if (gastoLucro) {
    gastoLucro.innerText =
      formatarMoeda(lucroLiquido);
  }

  // G11: custo por dia trabalhado = gastos do período ÷ dias
  // distintos com lançamento de corrida no mesmo período.
  let custoPorDiaTrabalhado =
    document.getElementById("custoPorDiaTrabalhado");

  if (custoPorDiaTrabalhado) {
    let diasTrabalhadosPeriodo = new Set(
      corridasFiltradas
        .map(item => item.data)
        .filter(Boolean)
    ).size;

    custoPorDiaTrabalhado.innerText =
      diasTrabalhadosPeriodo > 0
        ? formatarMoeda(totalGastos / diasTrabalhadosPeriodo)
        : "—";
  }

  // G6: sobrou do trabalho (só gastos do carro) e sobrou depois
  // dos gastos pessoais (todos, igual ao lucro líquido acima,
  // que não muda de valor).
  let separacaoGastos = separarSobrouTrabalhoPessoal(
    faturamentoPeriodo,
    gastosFiltrados
  );
  let sobrouTrabalho = document.getElementById("sobrouTrabalho");
  let sobrouDepoisPessoais =
    document.getElementById("sobrouDepoisPessoais");
  if (sobrouTrabalho) {
    sobrouTrabalho.innerText =
      formatarMoeda(separacaoGastos.sobrouTrabalho);
  }
  if (sobrouDepoisPessoais) {
    sobrouDepoisPessoais.innerText =
      formatarMoeda(separacaoGastos.sobrouDepoisPessoais);
  }

  // G4: consumo médio, custo de combustível por km e custo
  // total por km no período selecionado (método do tanque cheio
  // simplificado, ver calcularCustoPorKm).
  let conteudoCombustivelCustoKm =
    document.getElementById("conteudoCombustivelCustoKm");
  if (conteudoCombustivelCustoKm) {
    let custoPorKm = calcularCustoPorKm(gastosFiltrados, totalGastos);
    if (custoPorKm.avisoConsumo) {
      // MAT6 item 6: km implausível vira aviso, não número.
      conteudoCombustivelCustoKm.innerText =
        "⚠️ O consumo calculado ficou fora do normal (" +
        custoPorKm.consumoBrutoKmPorLitro.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) +
        " km/l). Confira o km do painel lançado nos abastecimentos para ver o custo por km certinho.";
    } else if (
      custoPorKm.kmRodados > 0 &&
      custoPorKm.consumoKmPorLitro !== null &&
      custoPorKm.custoCombustivelPorKm !== null
    ) {
      // MAT6 item 6: custo total só com base mínima de km;
      // abaixo disso, mostra quanto falta de base.
      const linhaCustoTotal = custoPorKm.custoTotalPorKm !== null
        ? `
        <div class="custo-km-linha">
          <span>💰 Custo total por km</span>
          <strong>${formatarMoeda(custoPorKm.custoTotalPorKm)}/km</strong>
        </div>`
        : `
        <small>💰 Custo total por km aparece com pelo menos ${custoPorKm.kmMinimoCustoTotal} km medidos entre abastecimentos (base atual: ${custoPorKm.kmRodados.toLocaleString("pt-BR")} km), para um trecho curto não distorcer a conta.</small>`;
      conteudoCombustivelCustoKm.innerHTML = `
        <div class="custo-km-linha">
          <span>🛣️ Consumo médio</span>
          <strong>${custoPorKm.consumoKmPorLitro.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km/l</strong>
        </div>
        <div class="custo-km-linha">
          <span>⛽ Custo de combustível por km</span>
          <strong>${formatarMoeda(custoPorKm.custoCombustivelPorKm)}/km</strong>
        </div>${linhaCustoTotal}
        <small>Base: ${custoPorKm.kmRodados.toLocaleString("pt-BR")} km rodados entre abastecimentos com litros e km informados.</small>
      `;
    } else {
      conteudoCombustivelCustoKm.innerText =
        "Informe litros e km ao abastecer para ver seu custo por km";
    }
  }

  if (gastoPercentualTexto) {
    gastoPercentualTexto.innerText =
      `Seus gastos representam ${percentualGastos}% do faturamento`;
  }
  if (lucroPercentualSelo) {
  lucroPercentualSelo.innerText =
    `${seloLucroPercentual(percentualGastos)}%`;
}
// A8: título do fechamento acompanha o período escolhido.
let tituloFechamento =
  document.getElementById("tituloFechamento");
if (tituloFechamento) {
  tituloFechamento.innerText =
    periodo === "semana"
      ? "📅 Fechamento da Semana"
      : periodo === "todos"
        ? "📅 Fechamento Geral"
        : "📅 Fechamento do Mês";
}

let fechamentoGastoFaturamento =
  document.getElementById(
    "fechamentoGastoFaturamento"
  );

let fechamentoGastoTotal =
  document.getElementById(
    "fechamentoGastoTotal"
  );

let fechamentoGastoLucro =
  document.getElementById(
    "fechamentoGastoLucro"
  );

let fechamentoGastoMargem =
  document.getElementById(
    "fechamentoGastoMargem"
  );

let lucroMesFinanceiro =
  faturamentoPeriodo - totalGastos;

let margemMesFinanceiro = 0;

if (faturamentoPeriodo > 0) {

  margemMesFinanceiro =
    Math.round(
      (lucroMesFinanceiro /
      faturamentoPeriodo) * 100
    );

}

if (fechamentoGastoFaturamento) {
  fechamentoGastoFaturamento.innerText =
    formatarMoeda(
      faturamentoPeriodo
    );
}

if (fechamentoGastoTotal) {
  fechamentoGastoTotal.innerText =
    formatarMoeda(
      totalGastos
    );
}

if (fechamentoGastoLucro) {
  fechamentoGastoLucro.innerText =
    formatarMoeda(
      lucroMesFinanceiro
    );
}

if (fechamentoGastoMargem) {
  fechamentoGastoMargem.innerText =
    margemMesFinanceiro + "%";
}

// INTEL item 4: previsão do mês fechando pelo sobrou de
// verdade, ao lado da projeção de faturamento. Só no
// período "mês"; em semana/geral a caixa some para não
// misturar períodos. Custos fixos fora, como decidido.
let caixaPrevisaoMes =
  document.getElementById("fechamentoPrevisaoSobrou");
if (caixaPrevisaoMes) {
  if (periodo !== "mes" || !usuarioAtual) {
    caixaPrevisaoMes.style.display = "none";
    caixaPrevisaoMes.innerHTML = "";
  } else {
    const previsaoMes = previsaoMesSobrouINTEL(
      minhasCorridasINTEL(),
      (gastosFirebase || []).filter(
        gasto => gasto && (!gasto.uid || gasto.uid === usuarioAtual.uid)
      ),
      hoje
    );
    caixaPrevisaoMes.style.display = "";
    if (previsaoMes.semDados) {
      caixaPrevisaoMes.innerText =
        "🔮 Lance seus dias deste mês e eu projeto quanto tende a sobrar depois dos gastos.";
    } else {
      caixaPrevisaoMes.innerHTML =
        `<strong>🔮 Se o mês seguir seu ritmo:</strong> ` +
        `faturamento perto de <strong class="visual-valor">${formatarMoeda(previsaoMes.projecaoFaturamento)}</strong>, ` +
        `gastos perto de <strong class="visual-valor">${formatarMoeda(previsaoMes.projecaoGastos)}</strong> e ` +
        `<strong class="visual-valor">sobrou perto de ${formatarMoeda(previsaoMes.projecaoSobrou)}</strong> ` +
        `(confiança ${previsaoMes.confianca}, ${previsaoMes.diasTrabalhados} dia(s) trabalhado(s) até aqui` +
        (previsaoMes.aprendendo
          ? "; começo de mês, projeção segurada pelo seu histórico"
          : "") +
        `).` +
        (previsaoMes.apertado
          ? " ⚠️ Nesse ritmo o mês tende a fechar apertado; vale olhar os gastos com calma."
          : "") +
        `<br><small>Estimativa pelo seu histórico, não é promessa. Custos fixos ficam fora desta conta, como você decidiu.</small>`;
    }
  }
}
let comparacaoGastoAtual =
  document.getElementById(
    "comparacaoGastoAtual"
  );

let comparacaoGastoAnterior =
  document.getElementById(
    "comparacaoGastoAnterior"
  );

let comparacaoGastoDiferenca =
  document.getElementById(
    "comparacaoGastoDiferenca"
  );

let comparacaoGastoVariacao =
  document.getElementById(
    "comparacaoGastoVariacao"
  );

let metaGastosValor =
  document.getElementById("metaGastosValor");

let metaGastosUsado =
  document.getElementById("metaGastosUsado");

let metaGastosPercentual =
  document.getElementById("metaGastosPercentual");

let barraMetaGastos =
  document.getElementById("barraMetaGastos");

let metaGastosStatus =
  document.getElementById("metaGastosStatus");

let mesAnterior =
  mesAtual === 0 ? 11 : mesAtual - 1;

let anoAnterior =
  mesAtual === 0 ? anoAtual - 1 : anoAtual;

let gastosMesAtual = gastos.filter(gasto => {
  if (!gasto.data) return false;

  let dataGasto =
    new Date(gasto.data + "T00:00:00");

  return (
    dataGasto.getMonth() === mesAtual &&
    dataGasto.getFullYear() === anoAtual
  );
});

// G8: mês passado só até o mesmo dia do mês de hoje, para a
// comparação ser justa (em mês anterior mais curto, o dia de hoje
// não existe lá e entra o mês anterior inteiro).
let gastosMesAnterior = gastos.filter(gasto => {
  if (!gasto.data) return false;

  let dataGasto =
    new Date(gasto.data + "T00:00:00");

  return (
    dataGasto.getMonth() === mesAnterior &&
    dataGasto.getFullYear() === anoAnterior &&
    dataGasto.getDate() <= hoje.getDate()
  );
});

let totalGastosMesAtual =
  gastosMesAtual.reduce(
    (soma, gasto) =>
      soma + Number(gasto.valor || 0),
    0
  );

let totalGastosMesAnterior =
  gastosMesAnterior.reduce(
    (soma, gasto) =>
      soma + Number(gasto.valor || 0),
    0
  );

// G9: meta e limite salvos na conta; localStorage é reserva.
let configGastosAtual = configGastosG9();
let metaGastosSalva = configGastosAtual.metaMensal;

// G9: campos já vêm preenchidos com o que está salvo.
let inputMetaGastosAtual =
  document.getElementById("inputMetaGastos");
if (inputMetaGastosAtual && document.activeElement !== inputMetaGastosAtual) {
  inputMetaGastosAtual.value =
    metaGastosSalva > 0 ? metaGastosSalva : "";
}
let inputLimiteGastosAtual =
  document.getElementById("inputLimitePercentualGastos");
if (inputLimiteGastosAtual && document.activeElement !== inputLimiteGastosAtual) {
  inputLimiteGastosAtual.value =
    configGastosAtual.limitePercentual;
}

let percentualMetaGastos =
  metaGastosSalva > 0
    ? Math.min(
        100,
        Math.round(
          (totalGastosMesAtual / metaGastosSalva) * 100
        )
      )
    : 0;

if (metaGastosValor) {
  metaGastosValor.innerText =
    formatarMoeda(metaGastosSalva);
}

if (metaGastosUsado) {
  metaGastosUsado.innerText =
    formatarMoeda(totalGastosMesAtual);
}

if (metaGastosPercentual) {
  metaGastosPercentual.innerText =
    percentualMetaGastos + "%";
}

if (barraMetaGastos) {
  barraMetaGastos.style.width =
    percentualMetaGastos + "%";
}

if (metaGastosStatus) {
  if (metaGastosSalva <= 0) {
    metaGastosStatus.innerText =
      "Defina uma meta mensal para acompanhar seus gastos.";
  } else if (totalGastosMesAtual <= metaGastosSalva) {
    metaGastosStatus.innerText =
      `Você ainda pode gastar ${formatarMoeda(
        metaGastosSalva - totalGastosMesAtual
      )} este mês.`;
  } else {
    metaGastosStatus.innerText =
      `Atenção: você passou da meta em ${formatarMoeda(
        totalGastosMesAtual - metaGastosSalva
      )}.`;
  }
}

/* COMPARAÇÃO DE GASTOS */
let diferencaGastos =
  totalGastosMesAtual - totalGastosMesAnterior;

let variacaoGastos = 0;

if (totalGastosMesAnterior > 0) {
  variacaoGastos =
    Math.round(
      (diferencaGastos /
        totalGastosMesAnterior) *
        100
    );
}

let emojiComparacao =
  diferencaGastos <= 0 ? "🟢" : "🔴";

let textoDiferenca =
  diferencaGastos <= 0
    ? `Economia de ${formatarMoeda(
        Math.abs(diferencaGastos)
      )}`
    : `Aumento de ${formatarMoeda(diferencaGastos)}`;

if (comparacaoGastoAtual) {
  comparacaoGastoAtual.innerText =
    formatarMoeda(totalGastosMesAtual);
}

if (comparacaoGastoAnterior) {
  comparacaoGastoAnterior.innerText =
    formatarMoeda(totalGastosMesAnterior);
}

if (comparacaoGastoDiferenca) {
  comparacaoGastoDiferenca.innerText =
    `${emojiComparacao} ${textoDiferenca}`;
}

if (comparacaoGastoVariacao) {
  comparacaoGastoVariacao.innerText =
    totalGastosMesAnterior > 0
      ? `${variacaoGastos}%`
      : "Sem mês anterior";
}
// GH: histórico completo com filtros próprios (período,
// categoria e busca), sem recolher em 3 dias como antes.
// Os filtros do histórico não mudam o resumo nem o lucro
// calculados acima, e custo fixo pago entra só para
// consulta. Salvar/editar/excluir gasto recarrega os
// gastos e passa por aqui, então o histórico atualiza.
renderizarHistoricoGastosGH();
}
// G9: salva meta mensal e limite percentual juntos na conta
// (doc usuarios, como a metaSemanal) e no localStorage como
// reserva/offline. Meta vazia/0 apaga a meta, como antes.
async function salvarMetaGastos() {

  let input =
    document.getElementById("inputMetaGastos");

  if (!input) return;

  let valor = Math.max(0, numeroSeguro(input.value));

  let inputLimite =
    document.getElementById("inputLimitePercentualGastos");

  let limiteDigitado =
    inputLimite ? numeroSeguro(inputLimite.value) : 0;

  // G9: limite inválido/vazio volta ao padrão de 40%.
  let limite =
    limiteDigitado > 0
      ? Math.min(100, limiteDigitado)
      : 40;

  localStorage.setItem("metaGastosMMS", valor);
  localStorage.setItem("limitePercentualGastosMMS", limite);

  if (dadosUsuario) {
    dadosUsuario.metaGastosMensal = valor;
    dadosUsuario.limitePercentualGastos = limite;
  }

  if (usuarioAtual) {
    try {
      await updateDoc(
        doc(db, "usuarios", usuarioAtual.uid),
        {
          metaGastosMensal: valor,
          limitePercentualGastos: limite
        }
      );
    } catch (erro) {
      // G9: offline, fica salvo no aparelho e vale como reserva.
      console.error("Erro ao salvar meta de gastos na conta:", erro);
      alert("Meta salva neste aparelho. Não foi possível salvar na conta agora (sem conexão?).");
    }
  }

  atualizarGastos();
  atualizarAvisosHome();

}
function setValorRapido(valor) {
  let valorInput = document.getElementById("valor");

  if (valorInput) {
    valorInput.value = valor;
  }
}
function setCorridasRapidas(qtd) {
  let corridasInput = document.getElementById("corridas");

  if (corridasInput) {
    corridasInput.value = qtd;
  }
}

window.entrar = entrar;
window.cadastrar = cadastrar;
window.sair = sair;
window.adicionar = adicionar;
// TURNOS: botões do formulário de turnos.
window.adicionarTurnoTURNOS = adicionarTurnoTURNOS;
window.removerTurnoTURNOS = removerTurnoTURNOS;
window.atualizarResumoTurnosTURNOS = atualizarResumoTurnosTURNOS;
// TURNOS: formulário começa com um turno vazio.
desenharTurnosFormularioTURNOS([]);
window.abrirTela = abrirTela;
window.resetSemana = resetSemana;
window.excluirCorrida = excluirCorrida;
window.editarCorrida = editarCorrida;
window.aprovarUsuario = aprovarUsuario;
window.atualizarAdmin = atualizarAdmin; // ADMIN-FIX: botão Atualizar lista
window.bloquearUsuario = bloquearUsuario;
window.tornarAdmin = tornarAdmin;
window.salvarMeta = salvarMeta;
window.criarGrupo = criarGrupo;
window.excluirConta = excluirConta;
window.removerAdmin = removerAdmin;
window.baixarBackup = baixarBackup;
window.migrarRankingPublicoAdminCOMPARACAO = migrarRankingPublicoAdminCOMPARACAO;
window.rodarMigracoesAdminENXUGAR = rodarMigracoesAdminENXUGAR;
window.usarMetaRecomendada = usarMetaRecomendada;
window.usarMetaConservadora =usarMetaConservadora;
window.usarMetaDesafio =usarMetaDesafio;
window.abrirFormularioGasto =abrirFormularioGasto;
// G2: atalho de gasto rápido usado pelos botões da aba de gastos.
window.gastoRapido = gastoRapido;
// G4/G6: troca de categoria no formulário de gasto.
window.aoTrocarCategoriaGasto = aoTrocarCategoriaGasto;
window.salvarGasto =salvarGasto;
window.editarGasto = editarGasto;
window.excluirGasto = excluirGasto;
window.solicitarEntradaGrupo = solicitarEntradaGrupo;
window.buscarGrupo = buscarGrupo;
window.mudarPeriodoGastos = mudarPeriodoGastos;
window.carregarGastosFirebase =carregarGastosFirebase;
window.recuperarSenha = recuperarSenha;
window.salvarMetaGastos = salvarMetaGastos; 
window.pesquisarPeriodoHistorico = pesquisarPeriodoHistorico;

window.mudarSemanaGrafico =
  function(direcao) {

    offsetSemanaGrafico += direcao;

    /*
      Nunca permite ir
      para uma semana futura.
    */

    if (offsetSemanaGrafico > 0) {
      offsetSemanaGrafico = 0;
    }

    carregarSemanaGrafico();
  };
  // GH: filtros do histórico usados no onchange/oninput.
  window.aplicarFiltroHistoricoGH = aplicarFiltroHistoricoGH;
  window.salvarCustoFixo = salvarCustoFixo
  window.editarCustoFixo = editarCustoFixo;
window.excluirCustoFixo = excluirCustoFixo;
window.abrirFormularioCustoFixo =
  abrirFormularioCustoFixo;

window.fecharFormularioCustoFixo =
  fecharFormularioCustoFixo;

window.salvarCustoFixo =
  salvarCustoFixo;

window.editarCustoFixo =
  editarCustoFixo;

window.excluirCustoFixo =
  excluirCustoFixo;
  window.confirmarPagamentoCustoFixo =
  confirmarPagamentoCustoFixo;
  // G5/G9: avisos da home e reservas usados no onclick.
  window.abrirCustosFixosHomeG5 = abrirCustosFixosHomeG5;
  window.abrirGastosHomeG9 = abrirGastosHomeG9;
  window.salvarReservaCarro = salvarReservaCarro;
  window.excluirReservaCarro = excluirReservaCarro;
  window.mudarSubabaGastos =
  mudarSubabaGastos;

// ============================================================
// INSTALAVEL (01/01/2027) - semana 1 dos primeiros testadores
// O manifest e os icones ja existiam, mas o sw.js nunca era
// registrado: sem isso o Chrome nao oferece instalar o MMS.
// Aqui: registra o service worker, guarda o convite de
// instalacao do navegador e liga os botoes "Instalar o MMS"
// (login e Mais > Configuracoes). Se o navegador nao oferecer
// o convite, mostra o caminho manual. Ja instalado, os botoes
// somem para nao parecer tarefa pendente.
// ============================================================
let conviteInstalacaoMMS = null;

function mmsJaInstalado() {
  return window.matchMedia("(display-mode: standalone)").matches
    || window.navigator.standalone === true;
}

function esconderInstalarMMS() {
  const cartao = document.getElementById("instalarMmsCard");
  if (cartao) cartao.style.display = "none";
  const botaoMais = document.getElementById("btnInstalarMmsMais");
  if (botaoMais) botaoMais.style.display = "none";
}

function mostrarAjudaInstalarMMS() {
  const ehIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const texto = ehIOS
    ? "No iPhone: toque em Compartilhar (o quadradinho com seta) e depois em \"Adicionar à Tela de Início\"."
    : "No Android: toque nos três pontinhos do navegador (⋮) e depois em \"Instalar app\" ou \"Adicionar à tela inicial\".";
  ["instalarMmsAjuda", "instalarMmsAjudaMais"].forEach(function(id) {
    const el = document.getElementById(id);
    if (el) { el.textContent = texto; el.style.display = "block"; }
  });
}

window.instalarMMS = async function() {
  if (mmsJaInstalado()) { esconderInstalarMMS(); return; }
  if (!conviteInstalacaoMMS) { mostrarAjudaInstalarMMS(); return; }
  conviteInstalacaoMMS.prompt();
  const escolha = await conviteInstalacaoMMS.userChoice;
  conviteInstalacaoMMS = null;
  if (escolha && escolha.outcome === "accepted") {
    esconderInstalarMMS();
  } else {
    mostrarAjudaInstalarMMS();
  }
};

window.addEventListener("beforeinstallprompt", function(evento) {
  evento.preventDefault();
  conviteInstalacaoMMS = evento;
});

window.addEventListener("appinstalled", function() {
  conviteInstalacaoMMS = null;
  esconderInstalarMMS();
});

if (mmsJaInstalado()) {
  esconderInstalarMMS();
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", function() {
    navigator.serviceWorker.register("./sw.js").catch(function(erro) {
      console.warn("MMS: service worker nao registrou:", erro);
    });
  });
}
