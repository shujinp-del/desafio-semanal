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
  where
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
let metaRecomendadaAtual = 0;
let metaConservadoraAtual = 0;
let metaDesafioAtual = 0;

let grafico;
let graficoLinha;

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
let historicoGastosExpandido = false;

/* =====================================================
   JORNADA MMS
   ===================================================== */

let jornadaAtiva = null;
let intervaloJornada = null;
let jornadasFirebase = [];
let jornadaEditandoId = null;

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
function horasTrabalhadas(inicio, termino) {
  const comeco = minutosDoHorario(inicio);
  const fim = minutosDoHorario(termino);
  if (comeco === null || fim === null) return null;
  let minutos = fim - comeco;
  if (minutos < 0) minutos += 24 * 60;
  if (minutos <= 0 || minutos > 16 * 60) return null;
  return minutos / 60;
}

// C13: média de ganho por hora ponderada pelas horas.
// Agrupa por dia: soma os ganhos do dia e usa as horas uma vez só,
// mesmo se o motorista lançar Uber e 99 separados no mesmo dia.
function ganhoPorHoraMedio(lancamentos) {
  const porDia = {};
  for (const item of lancamentos || []) {
    if (!item || !item.data) continue;
    if (!porDia[item.data]) porDia[item.data] = { total: 0, horas: null };
    porDia[item.data].total += numeroSeguro(item.valor);
    const horas = horasTrabalhadas(item.horaInicioDia, item.horaTerminoDia);
    if (horas !== null) {
      porDia[item.data].horas = Math.max(porDia[item.data].horas || 0, horas);
    }
  }
  let totalGanhos = 0;
  let totalHoras = 0;
  for (const dia of Object.values(porDia)) {
    if (dia.horas) {
      totalGanhos += dia.total;
      totalHoras += dia.horas;
    }
  }
  if (totalHoras <= 0) return null;
  return totalGanhos / totalHoras;
}

// C13: linha do histórico quando o lançamento tem horário.
function linhaGanhoPorHora(item) {
  const horas = horasTrabalhadas(item?.horaInicioDia, item?.horaTerminoDia);
  if (horas === null) return "";
  const porHora = numeroSeguro(item.valor) / horas;
  return `<div>⏰ ${item.horaInicioDia} às ${item.horaTerminoDia} (${horas.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}h) • ${formatarMoeda(porHora)}/h</div>`;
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
  const frequencia = Math.min(1, diasTrabalhados / Math.max(1, diasDecorridos));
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

// B9: corridas precisam ser número inteiro maior ou igual a zero.
function corridasValidas(valor) {
  if (valor === "" || valor === null || valor === undefined) return true;
  const numero = Number(valor);
  return Number.isFinite(numero) && numero >= 0 && Number.isInteger(numero);
}

// B11: jornada manual pode virar a noite (ex.: 22h às 2h = 4h).
// Retorna a data de fim ajustada, ou null se for inválida (igual ou > 16h).
function ajustarFimJornadaManual(inicio, fim) {
  const fimAjustado = new Date(fim);
  if (fimAjustado.getTime() === inicio.getTime()) return null;
  if (fimAjustado < inicio) {
    fimAjustado.setDate(fimAjustado.getDate() + 1);
  }
  const duracaoHoras = (fimAjustado - inicio) / 3600000;
  if (!(duracaoHoras > 0) || duracaoHoras > 16) return null;
  return fimAjustado;
}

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
  let botaoGeral = document.getElementById("botaoGeral");
  let botaoAdmin = document.getElementById("botaoAdmin");
  let botaoAdminMais = document.getElementById("botaoAdminMais");

  if (botaoGeral) {
    botaoGeral.style.display = usuarioEhAdmin() ? "block" : "none";
  }

  if (botaoAdmin) {
    botaoAdmin.style.display = usuarioEhAdmin() ? "block" : "none";
  }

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

    await setDoc(
      doc(db, "usuarios", credencial.user.uid),
      {
        email,
        status: "pendente",
        papel: "motorista",
        metaSemanal: 0,
        criadoEm: serverTimestamp()
      }
    );

    alert("Conta criada! Aguarde aprovação.");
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
    await setDoc(usuarioRef, {
      email: usuario.email,
      status: "pendente",
      papel: "motorista",
      metaSemanal: 0,
      criadoEm: serverTimestamp()
    });

    dadosUsuario = {
      email: usuario.email,
      status: "pendente",
      papel: "motorista",
      metaSemanal: 0
    };
  } else {
    dadosUsuario = usuarioSnap.data();
  }

  if (
    dadosUsuario.status !== "ativo" &&
    dadosUsuario.status !== "admin"
  ) {
    if (menu) {
      menu.style.display = "none";
    }

    aplicarPrivacidadeMenus();

    mostrarStatusLogin("⏳ Sua conta está aguardando aprovação.");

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

  abrirTela("home");

  iniciarSincronia();
});

async function obterCorridasSemanaDoGrupo(corridasSemana) {
  if (!dadosUsuario || !dadosUsuario.grupoId) {
    return [];
  }

  try {
    let grupoRef = doc(db, "grupos", dadosUsuario.grupoId);
    let grupoSnap = await getDoc(grupoRef);

    if (!grupoSnap.exists()) {
      return [];
    }

    let grupo = grupoSnap.data();
    let membros = grupo.membros || [];

    let idsMembros = membros.map(m => m.uid);
    let emailsMembros = membros.map(m => m.email);

    return corridasSemana.filter(corrida =>
      idsMembros.includes(corrida.uid) ||
      emailsMembros.includes(corrida.email)
    );

  } catch (erro) {
    console.error("Erro ao obter corridas do grupo:", erro);
    return [];
  }
}
function iniciarSincronia() {
  pararSincronia = onSnapshot(
    collection(db, "corridas"),
    snapshot => {
      let todasCorridas = [];
      let corridasSemana = [];

      snapshot.forEach(docSnap => {
        let item = docSnap.data();

        let corrida = {
          id: docSnap.id,
          ...item
        };

        if (
          corrida.nome &&
          corrida.valor &&
          corrida.data
        ) {
          todasCorridas.push(corrida);

          if (estaNaSemanaAtual(corrida.data)) {
            corridasSemana.push(corrida);
          }
        }
      });

      corridasFirebase = todasCorridas;

  obterCorridasSemanaDoGrupo(corridasSemana)
  .then(corridasGrupoSemana => {
    ranking = montarRanking(corridasGrupoSemana);

    atualizarRanking();
    atualizarCampeonatoSemana();
    atualizarGrafico();
    atualizarGraficoLinha();
    atualizarAssistenteMMS();
  });

atualizarRankingMetas();

atualizarTudo();
atualizarHistoricoMensalCards();
atualizarComparativoMensal();
    }
  );
}

function montarRanking(corridas) {
  let mapa = {};
  corridas.forEach(item => {
    let chave = item.uid || item.email || item.nome.toLowerCase();
    
if (!mapa[chave]) {
    mapa[chave] = {
  uid: item.uid || "",
  email: item.email || "",
  nome: item.nome || item.email || "Motorista",
  valor: 0,
  corridas: 0,
  historico: []
};
    }

    mapa[chave].valor += numeroSeguro(item.valor);
    mapa[chave].corridas += Number(item.corridas || 0);

    mapa[chave].historico.push({
      id: item.id,
      data: item.data,
      valor: numeroSeguro(item.valor),
      corridas: Number(item.corridas || 0)
    });
  });

  let lista = Object.values(mapa);

  lista.sort((a, b) => b.valor - a.valor);

  return lista;
}

async function atualizarRankingMetas() {
  let lista = document.getElementById("rankingMetas");

  if (!lista) return;

  lista.innerHTML = "";

  let usuariosSnap = await getDocs(collection(db, "usuarios"));

  let rankingTemp = [];
  let membrosGrupo = [];

if (dadosUsuario && dadosUsuario.grupoId) {
  let grupoSnap = await getDoc(
    doc(db, "grupos", dadosUsuario.grupoId)
  );

 if (grupoSnap.exists()) {

  let grupo =
    grupoSnap.data();

  membrosGrupo =
  grupo.membros || [];

dadosUsuario.membrosGrupo =
  membrosGrupo;

carregarEventosGrupo();
}
}

let emailsGrupo = membrosGrupo.map(m => m.email);

  usuariosSnap.forEach(docSnap => {
    let usuario = docSnap.data();
    if (
  dadosUsuario &&
  dadosUsuario.grupoId &&
  !emailsGrupo.includes(usuario.email)
) {
  return;
}

    if (!usuario.metaSemanal || usuario.metaSemanal <= 0) {
      return;
    }

    let minhas = corridasFirebase.filter(
      item =>
        item.email === usuario.email &&
        estaNaSemanaAtual(item.data)
    );

    let total = minhas.reduce(
      (soma, item) => soma + numeroSeguro(item.valor),
      0
    );
    console.log("Total:", total);
console.log("Minhas:", minhas);

    let progresso = Math.round(
      (total / usuario.metaSemanal) * 100
    );

    rankingTemp.push({
      email: usuario.email,
      progresso,
      total,
      meta: usuario.metaSemanal
    });
  });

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
          ${medalha} ${item.email}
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
      dadosUsuario.status !== "admin"
    )
  ) {
    alert("Sua conta ainda não foi aprovada");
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

  // C13: horários do dia, opcionais. Só um preenchido não salva horário.
  let horaInicioDia =
    document.getElementById("horaInicioDia")?.value || "";
  let horaTerminoDia =
    document.getElementById("horaTerminoDia")?.value || "";
  if (!horaInicioDia || !horaTerminoDia) {
    horaInicioDia = "";
    horaTerminoDia = "";
  } else if (horasTrabalhadas(horaInicioDia, horaTerminoDia) === null) {
    alert("Confira os horários: o dia precisa ter até 16 horas entre começo e término");
    return;
  }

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
  // C13: lançamentos antigos não têm horário, campo fica vazio.
  let campoInicio = document.getElementById("horaInicioDia");
  let campoTermino = document.getElementById("horaTerminoDia");
  if (campoInicio) campoInicio.value = corrida.horaInicioDia || "";
  if (campoTermino) campoTermino.value = corrida.horaTerminoDia || "";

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

    atualizarMetas();
    atualizarRankingMetas();
    atualizarMelhorDia();
    atualizarPiorDia();
    atualizarFechamentoMensal();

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
  let badgeEl = document.getElementById("badgeMeta");
  let notificacaoEl = document.getElementById("notificacaoMeta");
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

  if (badgeEl) {
    if (meta <= 0) {
      badgeEl.innerHTML = "😴 Defina uma meta para ganhar badges";
    } else if (progresso >= 120) {
      badgeEl.innerHTML = "🔥 Ultra Meta — passou de 120%";
    } else if (progresso >= 100) {
      badgeEl.innerHTML = "🏆 Meta Batida — desafio concluído";
    } else if (progresso >= 75) {
      badgeEl.innerHTML = "🥇 Ouro — 75% da meta";
    } else if (progresso >= 50) {
      badgeEl.innerHTML = "🥈 Prata — 50% da meta";
    } else if (progresso >= 25) {
      badgeEl.innerHTML = "🥉 Bronze — 25% da meta";
    } else {
      badgeEl.innerHTML = "🚀 Começando — siga lançando corridas";
    }
  }

  if (notificacaoEl) {
    let faltam = meta - totalAtual;

    if (meta <= 0) {
      notificacaoEl.innerHTML = "🚀 Defina uma meta para começar";
    } else if (faltam <= 0) {
      notificacaoEl.innerHTML = "🏆 Parabéns! Você bateu sua meta semanal!";
    } else if (faltam <= meta * 0.1) {
      notificacaoEl.innerHTML =
        `🔥 Falta pouco! Só ${formatarMoeda(faltam)} para bater sua meta.`;
    } else {
      notificacaoEl.innerHTML =
        `🔔 Faltam ${formatarMoeda(faltam)} para sua meta semanal.`;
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

  let metaNecessaria =
    meta + gastosSemana;

  let faltam =
    Math.max(
      0,
      metaNecessaria - faturamento
    );

  let hoje = new Date();

  let diaSemana = hoje.getDay();

  // A3: conta hoje e todos os dias até domingo.
  let diasRestantes =
    diasRestantesNaSemana(hoje);

  let porDia =
    faltam /
    Math.max(1, diasRestantes);

  document.getElementById(
    "metaRealDesejada"
  ).innerText =
    formatarMoeda(meta);

  document.getElementById(
    "metaRealGastos"
  ).innerText =
    formatarMoeda(gastosSemana);

  document.getElementById(
    "metaRealNecessaria"
  ).innerText =
    formatarMoeda(metaNecessaria);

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
      "🏆 Meta real alcançada!";
  } else {
    status.innerText =
      `🚖 Restam ${diasRestantes} dia(s) para concluir a meta.`;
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

function atualizarFechamentoMensal() {
  if (!usuarioAtual) return;

  let totalEl = document.getElementById("fechamentoTotalMes");
  let corridasEl = document.getElementById("fechamentoCorridasMes");
  let mediaEl = document.getElementById("fechamentoMediaDiariaMes");
  let melhorDiaEl = document.getElementById("fechamentoMelhorDiaMes");

  if (!totalEl || !corridasEl || !mediaEl || !melhorDiaEl) return;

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

  let totalMes = minhasMes.reduce(
    (soma, item) => soma + numeroSeguro(item.valor),
    0
  );

  let totalCorridas = minhasMes.reduce(
    (soma, item) => soma + Number(item.corridas || 0),
    0
  );

  let diasTrabalhados = new Set(
    minhasMes.map(item => item.data)
  ).size;

  let mediaDiaria = 0;

  if (diasTrabalhados > 0) {
    mediaDiaria = totalMes / diasTrabalhados;
  }

  let mapaDias = {};

  minhasMes.forEach(item => {
    if (!mapaDias[item.data]) {
      mapaDias[item.data] = 0;
    }

    mapaDias[item.data] += numeroSeguro(item.valor);
  });

  let melhorDia = "-";
  let maiorValor = 0;

  Object.keys(mapaDias).forEach(data => {
    if (mapaDias[data] > maiorValor) {
      maiorValor = mapaDias[data];

      let dataObj = new Date(data + "T00:00:00");

      melhorDia = dataObj.toLocaleDateString("pt-BR", {
        weekday: "long"
      });
    }
  });

  totalEl.innerText = formatarMoeda(totalMes);
  corridasEl.innerText = totalCorridas;
  mediaEl.innerText = formatarMoeda(mediaDiaria);
  melhorDiaEl.innerText = melhorDia;
}

async function atualizarAdmin() {
  let lista = document.getElementById("listaAdminUsuarios");

  if (!lista) return;

  if (!usuarioEhAdmin()) {
    lista.innerHTML = "<li>Acesso restrito.</li>";
    return;
  }

  lista.innerHTML = "";

  let usuariosSnap = await getDocs(collection(db, "usuarios"));

  usuariosSnap.forEach(docSnap => {
    let usuario = docSnap.data();
    let id = docSnap.id;

    lista.innerHTML += `
      <li>
        <div class="posicao">👤 ${usuario.email || "sem email"}</div>
        <br>
        <div>Status: <strong>${usuario.status}</strong></div>
        <div>Papel: <strong>${usuario.papel}</strong></div>
        <br>
        <button onclick="aprovarUsuario('${id}')">✅ Aprovar</button>
        <button onclick="bloquearUsuario('${id}')">🚫 Bloquear</button>
        <button onclick="tornarAdmin('${id}')">👑 Tornar admin</button>
        <button onclick="removerAdmin('${id}')">⬇️ Remover admin</button>
        <button onclick="excluirConta('${id}', '${usuario.email}')">🗑️ Excluir conta</button>
      </li>
    `;
  });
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

  alert("Usuário aprovado!");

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

/* =====================================================
   JORNADA MMS
   ===================================================== */

function obterDataLocalJornada() {

  const agora = new Date();

  return (
    `${agora.getFullYear()}-` +
    `${String(agora.getMonth() + 1).padStart(2, "0")}-` +
    `${String(agora.getDate()).padStart(2, "0")}`
  );

}


function formatarTempoJornada(milisegundos) {

  const totalSegundos =
    Math.max(
      0,
      Math.floor(milisegundos / 1000)
    );

  const horas =
    Math.floor(totalSegundos / 3600);

  const minutos =
    Math.floor(
      (totalSegundos % 3600) / 60
    );

  const segundos =
    totalSegundos % 60;

  return (
    `${String(horas).padStart(2, "0")}h ` +
    `${String(minutos).padStart(2, "0")}min ` +
    `${String(segundos).padStart(2, "0")}s`
  );

}


function atualizarCardJornadaMMS() {

  const status =
    document.getElementById("jornadaStatus");

  const texto =
    document.getElementById("jornadaTexto");

  const dados =
    document.getElementById("jornadaDados");

  const horaInicio =
    document.getElementById("jornadaHoraInicio");

  const tempoAtual =
    document.getElementById("jornadaTempoAtual");

  const botao =
    document.getElementById("botaoJornada");


  if (
    !status ||
    !texto ||
    !dados ||
    !horaInicio ||
    !tempoAtual ||
    !botao
  ) {
    return;
  }


  if (!jornadaAtiva) {

    status.innerText =
      "⚪ Parada";

    texto.innerText =
      "Inicie sua jornada para acompanhar seu tempo de trabalho.";

    dados.style.display =
      "none";

    botao.innerText =
      "▶ Iniciar jornada";

    return;
  }


  status.innerText =
    "🟢 Em andamento";

  texto.innerText =
    "Sua jornada está sendo registrada.";

  dados.style.display =
    "grid";

  const inicio =
    new Date(jornadaAtiva.inicioMs);

  horaInicio.innerText =
    inicio.toLocaleTimeString(
      "pt-BR",
      {
        hour: "2-digit",
        minute: "2-digit"
      }
    );


  const tempoDecorrido =
    Date.now() -
    Number(jornadaAtiva.inicioMs);

  tempoAtual.innerText =
    formatarTempoJornada(
      tempoDecorrido
    );


  botao.innerText =
    "■ Encerrar jornada";

}


function iniciarCronometroJornada() {

  if (intervaloJornada) {

    clearInterval(
      intervaloJornada
    );

  }


  atualizarCardJornadaMMS();


  if (!jornadaAtiva) {
    return;
  }


  intervaloJornada =
    setInterval(() => {

      atualizarCardJornadaMMS();

    }, 1000);

}


function pararCronometroJornada() {

  if (intervaloJornada) {

    clearInterval(
      intervaloJornada
    );

    intervaloJornada = null;

  }

}


async function carregarJornadaMMS() {

  if (!usuarioAtual) {
    return;
  }


  try {

    const snapshot =
      await getDocs(
        collection(db, "jornadas")
      );


    jornadasFirebase = [];


    snapshot.forEach(docSnap => {

      const dados =
        docSnap.data();


      if (
        dados.uid === usuarioAtual.uid ||
        dados.email === usuarioAtual.email
      ) {

        jornadasFirebase.push({
          id: docSnap.id,
          ...dados
        });

      }

    });


    const jornadasAtivas =
      jornadasFirebase
        .filter(item =>
          item.status === "ativa"
        )
        .sort(
          (a, b) =>
            Number(b.inicioMs || 0) -
            Number(a.inicioMs || 0)
        );


    jornadaAtiva =
      jornadasAtivas.length > 0
        ? jornadasAtivas[0]
        : null;


    iniciarCronometroJornada();
    atualizarHistoricoJornadas();


  } catch (erro) {

    console.error(
      "Erro ao carregar Jornada MMS:",
      erro
    );

  }

}


async function iniciarJornadaMMS() {

  if (!usuarioAtual) {

    alert("Faça login primeiro.");

    return;

  }


  if (jornadaAtiva) {

    alert(
      "⏱ Você já possui uma jornada em andamento."
    );

    return;

  }


  const botao =
    document.getElementById(
      "botaoJornada"
    );


  if (botao) {
    botao.disabled = true;
  }


  try {

    /*
      Confere novamente no Firebase
      antes de iniciar outra jornada.
    */

    await carregarJornadaMMS();


    if (jornadaAtiva) {

      alert(
        "⏱ Você já possui uma jornada em andamento."
      );

      return;

    }


    const agora =
      new Date();


    const novaJornada = {

      uid:
        usuarioAtual.uid,

      email:
        usuarioAtual.email,

      data:
        obterDataLocalJornada(),

      inicioISO:
        agora.toISOString(),

      inicioMs:
        agora.getTime(),

      fimISO:
        null,

      fimMs:
        null,

      duracaoSegundos:
        null,

      duracaoMinutos:
        null,

      status:
        "ativa",

      criadoEm:
        serverTimestamp()

    };


    const documento =
      await addDoc(
        collection(db, "jornadas"),
        novaJornada
      );


    jornadaAtiva = {

      id:
        documento.id,

      ...novaJornada

    };


    iniciarCronometroJornada();


  } catch (erro) {

    console.error(
      "Erro ao iniciar jornada:",
      erro
    );

    alert(
      "Não foi possível iniciar a jornada."
    );

  } finally {

    if (botao) {
      botao.disabled = false;
    }

  }

}


async function encerrarJornadaMMS() {

  if (!jornadaAtiva) {

    alert(
      "Nenhuma jornada está em andamento."
    );

    return;

  }


  const botao =
    document.getElementById(
      "botaoJornada"
    );


  if (botao) {
    botao.disabled = true;
  }


  try {

    const agora =
      new Date();


    const inicioMs =
      Number(
        jornadaAtiva.inicioMs
      );


    const fimMs =
      agora.getTime();


    const duracaoSegundos =
      Math.max(
        0,
        Math.floor(
          (fimMs - inicioMs) / 1000
        )
      );


    const duracaoMinutos =
      Math.round(
        duracaoSegundos / 60
      );


    await updateDoc(
      doc(
        db,
        "jornadas",
        jornadaAtiva.id
      ),
      {

        fimISO:
          agora.toISOString(),

        fimMs:
          fimMs,

        duracaoSegundos:
          duracaoSegundos,

        duracaoMinutos:
          duracaoMinutos,

        status:
          "finalizada",

        atualizadoEm:
          serverTimestamp()

      }
    );


    pararCronometroJornada();

    jornadaAtiva = null;

    await carregarJornadaMMS();


    alert(
      "✅ Jornada encerrada!"
    );


  } catch (erro) {

    console.error(
      "Erro ao encerrar jornada:",
      erro
    );

    alert(
      "Não foi possível encerrar a jornada."
    );

  } finally {

    if (botao) {
      botao.disabled = false;
    }

  }

}


async function alternarJornadaMMS() {

  if (jornadaAtiva) {

    await encerrarJornadaMMS();

  } else {

    await iniciarJornadaMMS();

  }

}

async function adicionarJornadaManual(data, horaInicio, horaFim) {

  if (!usuarioAtual) {
    alert("Faça login primeiro.");
    return;
  }

  if (!data || !horaInicio || !horaFim) {
    alert("Preencha a data, o horário de início e o horário de fim.");
    return;
  }

  try {

    const inicio = new Date(`${data}T${horaInicio}:00`);
    // B11: permite virar a noite, ex.: 22h às 2h.
    const fim = ajustarFimJornadaManual(
      inicio,
      new Date(`${data}T${horaFim}:00`)
    );

    if (!fim) {
      alert("Confira os horários: a jornada precisa ter mais de 0 e no máximo 16 horas.");
      return;
    }

    const inicioMs = inicio.getTime();
    const fimMs = fim.getTime();

    const duracaoSegundos =
      Math.floor((fimMs - inicioMs) / 1000);

    const duracaoMinutos =
      Math.round(duracaoSegundos / 60);

    await addDoc(
      collection(db, "jornadas"),
      {
        uid: usuarioAtual.uid,
        email: usuarioAtual.email,

        data: data,

        inicioISO: inicio.toISOString(),
        inicioMs: inicioMs,

        fimISO: fim.toISOString(),
        fimMs: fimMs,

        duracaoSegundos: duracaoSegundos,
        duracaoMinutos: duracaoMinutos,

        status: "finalizada",

        origem: "manual",

        criadoEm: serverTimestamp()
      }
    );

    await carregarJornadaMMS();

    alert("✅ Período adicionado!");

  } catch (erro) {

    console.error(
      "Erro ao adicionar jornada manual:",
      erro
    );

    alert("Não foi possível adicionar o período.");
  }
}
async function salvarJornadaManualHistorico() {

  const data =
    document.getElementById(
      "jornadaManualData"
    )?.value;

  const inicio =
    document.getElementById(
      "jornadaManualInicio"
    )?.value;

  const fim =
    document.getElementById(
      "jornadaManualFim"
    )?.value;

  if (!data || !inicio || !fim) {
    alert("Preencha data, início e fim.");
    return;
  }

  /*
    Se NÃO estamos editando,
    cria normalmente.
  */
  if (!jornadaEditandoId) {

    await adicionarJornadaManual(
      data,
      inicio,
      fim
    );

    return;
  }

  /*
    Se estamos editando,
    atualiza o registro existente.
  */

  try {

    const inicioData =
      new Date(
        `${data}T${inicio}:00`
      );

    // B11: permite virar a noite, ex.: 22h às 2h.
    const fimData = ajustarFimJornadaManual(
      inicioData,
      new Date(
        `${data}T${fim}:00`
      )
    );

    if (!fimData) {

      alert(
        "Confira os horários: a jornada precisa ter mais de 0 e no máximo 16 horas."
      );

      return;
    }

    const inicioMs =
      inicioData.getTime();

    const fimMs =
      fimData.getTime();

    const duracaoSegundos =
      Math.floor(
        (fimMs - inicioMs) / 1000
      );

    const duracaoMinutos =
      Math.round(
        duracaoSegundos / 60
      );

    await updateDoc(
      doc(
        db,
        "jornadas",
        jornadaEditandoId
      ),
      {
        data: data,

        inicioISO:
          inicioData.toISOString(),

        inicioMs: inicioMs,

        fimISO:
          fimData.toISOString(),

        fimMs: fimMs,

        duracaoSegundos:
          duracaoSegundos,

        duracaoMinutos:
          duracaoMinutos,

        atualizadoEm:
          serverTimestamp()
      }
    );

    jornadaEditandoId = null;

    await carregarJornadaMMS();

    alert(
      "✅ Período atualizado!"
    );

  } catch (erro) {

    console.error(
      "Erro ao editar jornada:",
      erro
    );

    alert(
      "Não foi possível atualizar o período."
    );

  }
}

function atualizarHistoricoJornadas() {

  const container =
    document.getElementById(
      "listaJornadasHistorico"
    );

  if (!container) {
    return;
  }

  const jornadasFinalizadas =
    jornadasFirebase
      .filter(item =>
        item.status === "finalizada"
      )
      .sort(
        (a, b) =>
          Number(b.inicioMs || 0) -
          Number(a.inicioMs || 0)
      );

  if (jornadasFinalizadas.length === 0) {

    container.innerHTML = `
      <p>
        Nenhum período registrado.
      </p>
    `;

    return;
  }

  /* =============================
     AGRUPA JORNADAS POR DIA
     ============================= */

  const dias = {};

  jornadasFinalizadas.forEach(jornada => {

    const data =
      jornada.data ||
      obterDataLocalJornada();

    if (!dias[data]) {

      dias[data] = {
        duracaoSegundos: 0,
        periodos: []
      };

    }

    dias[data].duracaoSegundos +=
      Number(
        jornada.duracaoSegundos || 0
      );

    dias[data].periodos.push(
      jornada
    );

  });

  const listaDias =
    Object.entries(dias)
      .sort(
        (a, b) =>
          b[0].localeCompare(a[0])
      )
      .slice(0, 3);

  container.innerHTML =
    listaDias
      .map(([data, dados]) => {

        const dataObj =
          new Date(
            `${data}T00:00:00`
          );

        const dataTexto =
          dataObj.toLocaleDateString(
            "pt-BR"
          );

        const totalMinutos =
  Math.floor(
    dados.duracaoSegundos / 60
  );

const horas =
  Math.floor(
    totalMinutos / 60
  );

const minutos =
  totalMinutos % 60;

const duracaoTotal =
  `${horas}h ${String(minutos).padStart(2, "0")}min`;

  const faturamentoDia =
  corridasFirebase
    .filter(item =>
      (
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email
      ) &&
      item.data === data
    )
    .reduce(
      (soma, item) =>
        soma + Number(item.valor || 0),
      0
    );

const horasTrabalhadas =
  dados.duracaoSegundos / 3600;

const mediaHora =
  horasTrabalhadas > 0
    ? faturamentoDia / horasTrabalhadas
    : 0;

        const periodosHTML =
  dados.periodos
    .map(jornada => {

      const inicio =
        new Date(
          Number(
            jornada.inicioMs
          )
        );

      const fim =
        new Date(
          Number(
            jornada.fimMs
          )
        );

      const inicioTexto =
        inicio.toLocaleTimeString(
          "pt-BR",
          {
            hour: "2-digit",
            minute: "2-digit"
          }
        );

      const fimTexto =
        fim.toLocaleTimeString(
          "pt-BR",
          {
            hour: "2-digit",
            minute: "2-digit"
          }
        );

      const totalMinutosPeriodo =
        Math.max(
          0,
          Math.floor(
            Number(
              jornada.duracaoSegundos || 0
            ) / 60
          )
        );

      const horasPeriodo =
        Math.floor(
          totalMinutosPeriodo / 60
        );

      const minutosPeriodo =
        totalMinutosPeriodo % 60;

      const duracao =
        horasPeriodo > 0
          ? `${horasPeriodo}h ${String(minutosPeriodo).padStart(2, "0")}min`
          : `${Math.max(1, minutosPeriodo)}min`;

      return `
        <div class="jornada-periodo-linha">

          <div class="jornada-periodo-info">

            <span>
              🕒 ${inicioTexto}
              →
              ${fimTexto}
            </span>

            <small>
              ${duracao}
            </small>

          </div>

          <div class="jornada-periodo-acoes">

            <button
              type="button"
              class="jornada-btn-editar"
              onclick="editarJornadaMMS('${jornada.id}')"
              title="Editar período"
            >
              ✏️
            </button>

            <button
              type="button"
              class="jornada-btn-excluir"
              onclick="excluirJornadaMMS('${jornada.id}')"
              title="Excluir período"
            >
              🗑️
            </button>

          </div>

        </div>
      `;

      })
    .join("");

  return `

    <details class="jornada-dia-historico">

      <summary>

        <div>

          <strong>
            📅 ${dataTexto}
          </strong>

          <small>
            ⏱ ${duracaoTotal}
          </small>

        </div>

        <div>

          <strong>
            ⚡ ${formatarMoeda(mediaHora)}/h
          </strong>

          <small>
            💰 ${formatarMoeda(faturamentoDia)}
          </small>

        </div>

      </summary>

      <div class="jornada-periodos-dia">

        ${periodosHTML}

      </div>

    </details>

  `;

})
.join("");

}

async function excluirJornadaMMS(id) {

  const confirmar =
    confirm(
      "Deseja excluir este período da jornada?"
    );

  if (!confirmar) {
    return;
  }

  try {

    await deleteDoc(
      doc(db, "jornadas", id)
    );

    await carregarJornadaMMS();

  } catch (erro) {

    console.error(
      "Erro ao excluir jornada:",
      erro
    );

    alert(
      "Não foi possível excluir o período."
    );

  }
}

function editarJornadaMMS(id) {

  jornadaEditandoId = id;

  const jornada =
    jornadasFirebase.find(
      item => item.id === id
    );

  if (!jornada) {
    return;
  }

  const data =
    jornada.data;

  const inicio =
    new Date(
      Number(jornada.inicioMs)
    );

  const fim =
    new Date(
      Number(jornada.fimMs)
    );

  const horaInicio =
    `${String(inicio.getHours()).padStart(2, "0")}:` +
    `${String(inicio.getMinutes()).padStart(2, "0")}`;

  const horaFim =
    `${String(fim.getHours()).padStart(2, "0")}:` +
    `${String(fim.getMinutes()).padStart(2, "0")}`;

  const campoData =
    document.getElementById(
      "jornadaManualData"
    );

  const campoInicio =
    document.getElementById(
      "jornadaManualInicio"
    );

  const campoFim =
    document.getElementById(
      "jornadaManualFim"
    );

  if (campoData) {
    campoData.value = data;
  }

  if (campoInicio) {
    campoInicio.value = horaInicio;
  }

  if (campoFim) {
    campoFim.value = horaFim;
  }
  const detalhesFormulario =
  document.querySelector(
    ".jornada-adicionar-detalhes"
  );

if (detalhesFormulario) {
  detalhesFormulario.open = true;

  detalhesFormulario.scrollIntoView({
    behavior: "smooth",
    block: "center"
  });
}

 
}

function abrirTela(id) {

  if (id === "adminTela" && !usuarioEhAdmin()) {
    alert("Acesso restrito ao admin.");
    abrirTela("home");
    return;
  }

  document.querySelectorAll(".tela").forEach(tela => {
    tela.classList.remove("ativa");
  });

  let tela = document.getElementById(id);

  if (tela) {
    tela.classList.add("ativa");
  }

  /* =========================
     HOME
     ========================= */

  if (id === "home") {
    carregarJornadaMMS();
  }

  /* =========================
     METAS
     ========================= */

  if (id === "metasTela") {
    carregarGastosFirebase();
    atualizarMetas();
    atualizarMetaReal();
    atualizarRankingMetas();
    atualizarMelhorDia();
    atualizarPiorDia();
    atualizarFechamentoMensal();
    atualizarMetaInteligente();
  }

  if (id === "adminTela") {
    atualizarAdmin();
  }

  if (id === "graficoTela") {
    atualizarHistoricoMensalCards();

    offsetSemanaGrafico = 0;

    carregarSemanaGrafico();
  }

  if (id === "historicoTela") {
  carregarGastosFirebase();
  atualizarHistoricoMensalCards();
  carregarJornadaMMS();
}

if (id === "minhasTela") {
  atualizarMinhasCorridas();
}

if (id === "rankingTela") {
  atualizarRankingMetas();
}

if (id === "grupoTela") {
  carregarGrupo();
}

if (id === "gastosTela") {
  carregarGastosFirebase();
  carregarCustosFixos();
}

if (id === "desafiosTela") {
  atualizarMetricas();
}

}

window.abrirTela = abrirTela;



function atualizarTudo() {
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


  atualizarRanking();
  atualizarLider();
  atualizarHallFama();
  atualizarAssistenteMMS();
  atualizarMetricas();
  atualizarHistoricoMensalCards();
  carregarGrupo();
  atualizarGrafico();
  atualizarGraficoLinha();
  atualizarHistoricoMensal();
  atualizarRecordes();
  atualizarComparativoMensal();
  //atualizarMelhorSemana();
  atualizarMinhasCorridas();
  atualizarMetas();
  atualizarMetaReal();
  atualizarRankingMetas();
  atualizarMelhorDia();
  atualizarPiorDia();
  atualizarFechamentoMensal();
  atualizarMetaInteligente();
  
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
            ${m.nome}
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

  if (!ranking || ranking.length === 0) {

    div.innerHTML = `
      <p>Nenhum resultado esta semana.</p>
    `;

    return;
  }

  let html = "";

  let medalhas = ["🥇", "🥈", "🥉"];

  ranking.slice(0, 3).forEach((item, index) => {

    html += `
      <div class="campeonato-item">

        <div class="campeonato-posicao">
          ${medalhas[index] || `${index + 1}º`}
        </div>

        <div class="campeonato-info">

          <strong>${item.nome}</strong><br>

          💰 ${formatarMoeda(item.valor)}<br>

          🚗 ${item.corridas} corridas

        </div>

      </div>
    `;

  });

  div.innerHTML = html;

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
        Nenhuma corrida registrada.
      </li>
    `;
  }

  totalEl.innerText = formatarMoeda(total);
}

function atualizarHistoricoMensal() {
  let lista = document.getElementById("listaHistorico");
  let totalEl = document.getElementById("totalHistoricoMensal");

  if (!lista || !totalEl) return;

  lista.innerHTML = "";

  let total = 0;
  let hoje = new Date();
  let mesAtual = hoje.getMonth();
  let anoAtual = hoje.getFullYear();

let corridasMes = corridasFirebase.filter(item => {
  if (!item.data || !usuarioAtual) return false;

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

  corridasMes.sort((a, b) => new Date(b.data) - new Date(a.data));

  corridasMes.forEach(item => {
    total += numeroSeguro(item.valor);

    lista.innerHTML += `
      <li>
        <div class="posicao">🚗 ${item.nome}</div>
        <br>
        <div class="valor">💰 ${formatarMoeda(item.valor)}</div>
    
<div>📅 ${formatarData(item.data)}</div>
<div>🏷️ ${item.origem || "Sem origem"}</div>
<div>🛣️ ${item.corridas || 0} corridas</div>${linhaGanhoPorHora(item)}<div class="dashboard-cards">
        <br>
        <button onclick="editarCorrida('${item.id}')">✏️ Editar</button>
        <button onclick="excluirCorrida('${item.id}')">🗑️ Excluir</button>
      </li>
    `;
  });

  console.log("Total calculado:", total);
totalEl.innerText = formatarMoeda(total);
}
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

  let emoji =
    tendencia >= 0
      ? "🔥"
      : "📉";

  let sinal =
    tendencia >= 0
      ? "+"
      : "";

  tendenciaEl.innerHTML =
`${emoji} ${sinal}${tendencia.toFixed(1)}%`;

if(tendencia>=0){

tendenciaEl.style.background="#0c9d58";

}else{

tendenciaEl.style.background="#d32f2f";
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
  diasRestantes
) {

  const textoDias =
    diasRestantes === 1
      ? "no próximo 1 dia"
      : `nos próximos ${diasRestantes} dias`;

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
        `Você já superou sua meta real em ` +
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

  // Está perto da meta: falta até 10%
  if (faltaAtual <= metaReal * 0.10) {
    return {
      prioridade: 85,
      titulo: `🎯 Você está muito perto!\n${formatarMoeda(projecaoFinal)}`,
      linha1:
        `Faltam ${formatarMoeda(faltaAtual)} para atingir sua meta.`,
      linha2:
        `Fazendo cerca de ${formatarMoeda(necessarioPorDia)} por dia ` +
        `${textoDias}, você consegue.`,
      classe: "assistente-amarelo"
    };
  }

  // Ritmo abaixo da meta
  return {
    prioridade: 90,
    titulo: `📉 Vamos recuperar o ritmo\n${formatarMoeda(projecaoFinal)}`,
    linha1:
      `Ainda faltam ${formatarMoeda(faltaAtual)} para sua meta.`,
    linha2:
      `Será preciso fazer cerca de ${formatarMoeda(necessarioPorDia)} por dia ` +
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

  if (!tituloEl || !linha1El || !linha2El) return;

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

console.log(
  "🔮 Projeção histórica MMS:",
  JSON.stringify(
    projecaoHistorica,
    null,
    2
  )
);

console.log(JSON.stringify(analiseHistorica, null, 2));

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
        (soma, item) => soma + Number(item.valor || 0),
        0
      );

  let metaReal =
    meta + gastosSemana;

  let diasTrabalhados =
    new Set(minhasSemana.map(item => item.data)).size;

  let mediaDiaria =
    diasTrabalhados > 0
      ? totalSemana / diasTrabalhados
      : 0;

  let projecaoFinal =
  mediaDiaria * 7;

if (
  projecaoHistorica &&
  projecaoHistorica.semanasUsadas >= 3 &&
  projecaoHistorica.projecaoProvavel > 0
) {
  projecaoFinal =
    projecaoHistorica.projecaoProvavel;
}
    const hoje = new Date();

let diaSemana = hoje.getDay();

// domingo = 0
if (diaSemana === 0) {
  diaSemana = 7;
}

let diasRestantes =
  Math.max(1, 8 - diaSemana);

let faltaParaMeta =
  Math.max(0, metaReal - totalSemana);

let necessarioPorDia =
  faltaParaMeta / diasRestantes;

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

if (insightEl) {
  insightEl.innerText =
    gerarInsightAssistente(dadosInsight);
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

  return;
}
  let insightMeta =
  obterInsightMeta(
    meta,
    totalSemana,
    projecaoFinal,
    metaReal,
    necessarioPorDia,
    diasRestantes
  );
  let insightRanking =
  obterInsightRanking(dadosInsight);

let melhorInsight = insightMeta;

if (melhorInsight) {

  tituloEl.innerText = melhorInsight.titulo;
  linha1El.innerText = melhorInsight.linha1;
  linha2El.innerText = melhorInsight.linha2;

  if (cardAssistente) {
    cardAssistente.classList.add(
      melhorInsight.classe
    );
  }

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

  // 2 - Meta
  if (dados.meta > 0 && dados.totalSemana < dados.meta) {

    let faltaMeta = dados.meta - dados.totalSemana;

    return `🎯 Faltam ${formatarMoeda(faltaMeta)} para bater sua meta semanal.`;
  }

  // 3 - Projeção
  if (dados.projecao > 0) {
    return `📈 Mantendo o ritmo, você fechará a semana com ${formatarMoeda(dados.projecao)}.`;
  }

  // 4 - Motivação
  return "🚀 Continue registrando suas corridas!";
} 

function atualizarLider() {
  let lider = document.getElementById("liderSemana");

  if (!lider || !usuarioAtual) return;

 let corridasBase = corridasFirebase.filter(item =>
  estaNaSemanaAtual(item.data)
);

if (
  dadosUsuario &&
  dadosUsuario.membrosGrupo &&
  dadosUsuario.membrosGrupo.length > 0
) {
  let emailsGrupo =
    dadosUsuario.membrosGrupo.map(membro => membro.email);

  corridasBase = corridasBase.filter(item =>
    emailsGrupo.includes(item.email)
  );
}

let rankingSemana =
  montarRanking(corridasBase);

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

  let posicao = rankingSemana.findIndex(
  item =>
    item.nome === dadosUsuario.nomeExibicao ||
    item.nome === usuarioAtual.email ||
    item.nome === usuarioAtual.displayName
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
      🏆 RANKING DA SEMANA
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

  let corridasBase = [...corridasFirebase];

  if (
    dadosUsuario &&
    dadosUsuario.membrosGrupo &&
    dadosUsuario.membrosGrupo.length > 0
  ) {
    let emailsGrupo = dadosUsuario.membrosGrupo.map(membro => membro.email);

    corridasBase = corridasBase.filter(item =>
      emailsGrupo.includes(item.email)
    );
  }

  let semanas = {};

  corridasBase.forEach(item => {
    if (!item.data) return;

    let inicio =
  obterInicioSemana(
    new Date(item.data + "T00:00:00")
  );
    let chaveSemana = chaveDataLocal(inicio);

    if (!semanas[chaveSemana]) {
      semanas[chaveSemana] = [];
    }

    semanas[chaveSemana].push(item);
  });

  let medalhas = [];

  Object.keys(semanas).forEach(chaveSemana => {
    let corridasSemana = semanas[chaveSemana];

    let rankingSemana = montarRanking(corridasSemana);

    let minhasSemana = corridasSemana.filter(item =>
      item.uid === usuarioAtual.uid ||
      item.email === usuarioAtual.email
    );

    if (minhasSemana.length === 0) return;

    let totalUsuario = minhasSemana.reduce(
      (soma, item) => soma + Number(item.valor || 0),
      0
    );

    let posicao =
      rankingSemana.findIndex(item => item.valor === totalUsuario) + 1;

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

  let totalSemanaValor = minhasSemana.reduce(
    (soma, item) => soma + numeroSeguro(item.valor),
    0
  );

  let corridasSemana = minhasSemana.reduce(
    (soma, item) => soma + Number(item.corridas || 0),
    0
  );
  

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
let projecaoMedia =
  document.getElementById("projecaoMedia");

let projecaoSemana =
  document.getElementById("projecaoSemana");

let projecaoStatus =
  document.getElementById("projecaoStatus");

// A2: dias que faltam no calendário até domingo, sem contar hoje
// se o motorista já lançou hoje (hoje já está no total).
let trabalhouHojeSemana = minhasSemana.some(
  item => item.data === chaveDataLocal(new Date())
);
let diasRestantes = Math.max(
  0,
  diasRestantesNaSemana(new Date()) - (trabalhouHojeSemana ? 1 : 0)
);

let projecaoFinal =
  totalSemanaValor +
  (mediaDiariaSemana * diasRestantes);

if (projecaoMedia) {
  projecaoMedia.innerText =
    `Média diária: ${formatarMoeda(mediaDiariaSemana)}`;
}

if (projecaoSemana) {
  projecaoSemana.innerText =
    `Projeção final: ${formatarMoeda(projecaoFinal)}`;
}

if (projecaoStatus) {

  let metaAtual =
    Number((dadosUsuario?.metaSemanal) || 0);

  let diferenca =
    projecaoFinal - metaAtual;

  if (metaAtual <= 0) {

    projecaoStatus.innerText =
      "Defina uma meta semanal.";

  } else if (diferenca >= 0) {

    projecaoStatus.innerText =
      `🎯 Você deve ultrapassar a meta em ${formatarMoeda(diferenca)}`;

  } else {

    projecaoStatus.innerText =
      `⚠️ Faltariam ${formatarMoeda(Math.abs(diferenca))} para atingir a meta`;

  }

}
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
  console.log(
  minhasSemana.map(item => ({
    origem: item.origem,
    valor: item.valor
  }))
);

  let homeTotal = document.getElementById("homeTotal");
  let faltamMetaHome =document.getElementById("faltamMetaHome");
let cardPrincipal =document.querySelector(".card-principal-v2");
  let homeMensal = document.getElementById("homeMensal");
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
let metaHomePorcentagem = document.getElementById("metaHomePorcentagem");

let metaSemanal = Number((dadosUsuario && dadosUsuario.metaSemanal) || 0);

let progressoMeta = 0;

if (metaSemanal > 0) {
  // A5: sem teto aqui, para o título de 120% ser alcançável.
  progressoMeta =
    Math.round((totalSemanaValor / metaSemanal) * 100);
}

if (homeTotal) homeTotal.innerText = formatarMoeda(totalSemanaValor);
if (homeMensal) homeMensal.innerText = formatarMoeda(totalMesValor);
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
let nivelXp = document.getElementById("nivelXp");
let xpAtual = document.getElementById("xpAtual");
let barraXp = document.getElementById("barraXp");

let xp = corridasSemana * 10;

let nivel = Math.floor(xp / 1000) + 1;

let xpNivelAtual = xp % 1000;

if (nivelXp) nivelXp.innerText = nivel;

if (xpAtual) {
  xpAtual.innerText = `${xpNivelAtual} / 1000 XP`;
}

if (barraXp) {
  barraXp.style.width = `${(xpNivelAtual / 1000) * 100}%`;
}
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

if (metaHomePorcentagem)
  metaHomePorcentagem.innerText = `${progressoMeta}%`;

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

  if (semanaGraficoCarregada) {

    return rankingGraficoSemana;

  }

  return ranking;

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


  if (
    !rankingGraficoSemana ||
    rankingGraficoSemana.length === 0
  ) {

    card.innerHTML = `
      <h3>🏆 Resultado da Semana</h3>

      <p>
        Nenhum resultado encontrado
        nesta semana.
      </p>
    `;

    return;

  }


  let medalhas =
    ["🥇", "🥈", "🥉"];


  let html = `
    <div class="resultado-semana-topo">

      <div>
        <small>🏆 CAMPEONATO</small>
        <h3>Resultado da Semana</h3>
      </div>

    </div>

    <div class="resultado-semana-ranking">
  `;


  rankingGraficoSemana
    .slice(0, 3)
    .forEach((item, index) => {

      let ehUsuario =
        item.uid === usuarioAtual?.uid ||
        item.email === usuarioAtual?.email;


      html += `
        <div
          class="resultado-semana-item
          ${ehUsuario ? "usuario-atual" : ""}"
        >

          <span class="resultado-medalha">
            ${medalhas[index]}
          </span>

          <div class="resultado-motorista">

            <strong>
              ${item.nome}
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

    });


  html += `
    </div>
  `;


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

  let dadosGrafico = obterRankingParaGrafico();
  let cores = [
  "#2563eb",
  "#dc2626",
  "#16a34a",
  "#facc15",
  "#9333ea",
  "#f97316",
  "#06b6d4",
  "#ec4899"
];

  let total = dadosGrafico.reduce(
    (soma, item) => soma + item.valor,
    0
  );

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

      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 20px Arial";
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

  grafico = new Chart(canvas.getContext("2d"), {
    type: "pie",

    data: {
      labels: dadosGrafico.map(m => m.nome),

      datasets: [{
        data: dadosPizza,
        backgroundColor: [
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
        ],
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
            color: "#ffffff",
            padding: 16,
            boxWidth: 14,
            boxHeight: 14,
            font: {
              size: 12,
              weight: "bold"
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
function atualizarInsightSemana() {
  if (!usuarioAtual) return;

  let melhorDiaEl = document.getElementById("insightMelhorDia");
  let valorEl = document.getElementById("insightValor");
  let corridasEl = document.getElementById("insightCorridas");
  let msgEl = document.querySelector(".insight-msg");

  if (!melhorDiaEl || !valorEl || !corridasEl) return;

  let minhasSemana = corridasFirebase.filter(item =>
    (
      item.uid === usuarioAtual.uid ||
      item.email === usuarioAtual.email
    ) &&
    estaNaSemanaAtual(item.data)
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

    mapaDias[item.data].valor += Number(item.valor || 0);
    mapaDias[item.data].corridas += Number(item.corridas || 0);

    totalSemana += Number(item.valor || 0);
  });

  let melhorData = null;

  Object.keys(mapaDias).forEach(data => {
    if (
      !melhorData ||
      mapaDias[data].valor > mapaDias[melhorData].valor
    ) {
      melhorData = data;
    }
  });

  if (!melhorData) {
    melhorDiaEl.innerText = "--";
    valorEl.innerText = formatarMoeda(0);
    corridasEl.innerText = 0;

    if (msgEl) {
      msgEl.innerText = "🚀 Continue nesse ritmo!";
    }

    return;
  }

  let dadosMelhorDia = mapaDias[melhorData];

  melhorDiaEl.innerText = formatarData(melhorData);
  valorEl.innerText = formatarMoeda(dadosMelhorDia.valor);
  corridasEl.innerText = dadosMelhorDia.corridas;

  let percentual = totalSemana > 0
    ? Math.round((dadosMelhorDia.valor / totalSemana) * 100)
    : 0;

  if (msgEl) {
    msgEl.innerText =
      `🚀 Seu melhor dia representou ${percentual}% da semana.`;
  }
}
function atualizarGraficoLinha() {

  let canvas =
    document.getElementById("graficoLinha");

  if (!canvas) return;


  let dadosGrafico =
    obterRankingParaGrafico();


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


      motorista.historico.forEach(item => {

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
  const coresCorrida = [
    "#22c55e",
    "#3b82f6",
    "#f97316",
    "#a855f7",
    "#ef4444",
    "#eab308",
    "#06b6d4",
    "#ec4899"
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

                  size: 11,

                  weight: "bold"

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
                color: "#d1d5db"
              },

              grid: {
                color:
                  "rgba(255,255,255,0.08)"
              }

            },


            y: {

              beginAtZero: true,

              ticks: {

                color: "#d1d5db",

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

}

function limparCampos() {
  document.getElementById("valor").value = "";
  document.getElementById("corridas").value = "";
  // C13: limpa os horários opcionais do dia.
  let campoInicio = document.getElementById("horaInicioDia");
  let campoTermino = document.getElementById("horaTerminoDia");
  if (campoInicio) campoInicio.value = "";
  if (campoTermino) campoTermino.value = "";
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
    let corridasSnap = await getDocs(collection(db, "corridas"));

    for (let documento of corridasSnap.docs) {
      let corrida = documento.data();

      if (corrida.email === email) {
        await deleteDoc(documento.ref);
      }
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

  let container =
    document.getElementById("historicoMensalCards");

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

if (container) {
  container.innerHTML = "";
}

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
  if (container) {
    container.innerHTML = `
      <div class="card">
        Nenhum histórico encontrado.
      </div>
    `;
  }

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

  if (container) {
  lista.forEach(([mes, dados]) => {
    let [ano, mesNumero] =
      mes.split("-");

    let nomeMes =
      nomesMeses[parseInt(mesNumero) - 1] +
      " " +
      ano;

    let media =
      dados.corridas > 0
        ? dados.total / dados.corridas
        : 0;

    container.innerHTML += `
      <div class="card card-mes-v2">

        <div class="mes-topo">
          <h3>📅 ${nomeMes}</h3>
        </div>

        <div class="mes-total">
          ${formatarMoeda(dados.total)}
        </div>

        <div class="mes-info">
          🚗 ${dados.corridas} corridas
        </div>

        <div class="mes-info">
          📈 Média ${formatarMoeda(media)}
        </div>

      </div>
    `;
  });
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


  /*
    Descobre os membros
    que devem aparecer.
  */

  let idsPermitidos = [];
  let emailsPermitidos = [];


  if (
    dadosUsuario &&
    dadosUsuario.grupoId
  ) {

    try {

      let grupoSnap =
        await getDoc(
          doc(
            db,
            "grupos",
            dadosUsuario.grupoId
          )
        );


      if (grupoSnap.exists()) {

        let membros =
          grupoSnap.data().membros || [];


        idsPermitidos =
          membros
            .map(item => item.uid)
            .filter(Boolean);


        emailsPermitidos =
          membros
            .map(item => item.email)
            .filter(Boolean);

      }

    } catch (erro) {

      console.error(
        "Erro ao carregar grupo para gráfico:",
        erro
      );

    }

  }


  /*
    Filtra todas as corridas
    para a semana selecionada.
  */

  corridasGraficoSemana =
    corridasFirebase.filter(item => {

      if (!item.data) {
        return false;
      }


      let dataCorrida =
        new Date(
          item.data + "T00:00:00"
        );


      let estaNaSemana =
        dataCorrida >= inicio &&
        dataCorrida <= fim;


      if (!estaNaSemana) {
        return false;
      }


      /*
        Com grupo:
        mostra os membros do grupo.
      */

      if (
        dadosUsuario &&
        dadosUsuario.grupoId
      ) {

        return (
          idsPermitidos.includes(item.uid) ||
          emailsPermitidos.includes(item.email)
        );

      }


      /*
        Sem grupo:
        somente o próprio usuário.
      */

      return (
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email
      );

    });


  /*
    Cria um ranking daquela
    semana específica.
  */

  rankingGraficoSemana =
    montarRanking(
      corridasGraficoSemana
    );


  semanaGraficoCarregada = true;


  /*
    Atualiza somente elementos
    da tela Gráficos.
  */

  atualizarGrafico();

  atualizarGraficoLinha();

  atualizarInsightSemanaGrafico();

  atualizarResumoSemanaGrafico();

  atualizarResultadoSemanaGrafico();

  atualizarComparativoSemanaGrafico();

}




function atualizarComparativoSemanal() {
  let card = document.getElementById("comparativoSemanalCard");

  if (!card || !usuarioAtual) return;

  let hoje = new Date();

  let inicioSemanaAtual =
  obterInicioSemana(hoje);

  let inicioSemanaPassada = new Date(inicioSemanaAtual);
  inicioSemanaPassada.setDate(inicioSemanaAtual.getDate() - 7);

  let fimSemanaPassada = new Date(inicioSemanaAtual);

  let totalAtual = 0;
  let totalPassada = 0;

  corridasFirebase.forEach(item => {
    if (
      item.uid !== usuarioAtual.uid &&
      item.email !== usuarioAtual.email
    ) return;

    if (!item.data) return;

    let data = new Date(item.data + "T00:00:00");

    if (data >= inicioSemanaAtual) {
      totalAtual += Number(item.valor || 0);
    } else if (
      data >= inicioSemanaPassada &&
      data < fimSemanaPassada
    ) {
      totalPassada += Number(item.valor || 0);
    }
  });

  let percentual = 0;

  if (totalPassada > 0) {
    percentual = ((totalAtual - totalPassada) / totalPassada) * 100;
  }

  let emoji = percentual >= 0 ? "🔥" : "📉";
  let sinal = percentual >= 0 ? "+" : "";

  card.innerHTML = `
    <div class="card destaque-home">
      <small>Comparação Semanal</small>

      <h2>${emoji} ${sinal}${percentual.toFixed(1)}%</h2>

      <p>Semana atual: ${formatarMoeda(totalAtual)}</p>

      <p>Semana passada: ${formatarMoeda(totalPassada)}</p>
    </div>
  `;
}

function pesquisarSemanaHistorico() {
  let input = document.getElementById("dataPesquisaSemana");
  let resultado = document.getElementById("resultadoSemanaHistorico");

  if (!input || !resultado || !usuarioAtual) return;

  let dataEscolhida = input.value;

  if (!dataEscolhida) {
    alert("Escolha uma data");
    return;
  }

  let inicioSemana = obterInicioSemana(
    new Date(dataEscolhida + "T00:00:00")
  );

  let fimSemana = new Date(inicioSemana);
  fimSemana.setDate(inicioSemana.getDate() + 6);
  fimSemana.setHours(23, 59, 59, 999);

  let corridasSemana = corridasFirebase.filter(item => {
    if (!item.data) return false;

    let dataCorrida = new Date(item.data + "T00:00:00");

    return (
      (
        item.uid === usuarioAtual.uid ||
        item.email === usuarioAtual.email
      ) &&
      dataCorrida >= inicioSemana &&
      dataCorrida <= fimSemana
    );
  });

  let total = corridasSemana.reduce(
    (soma, item) => soma + Number(item.valor || 0),
    0
  );

  let corridas = corridasSemana.reduce(
    (soma, item) => soma + Number(item.corridas || 0),
    0
  );

  let diasTrabalhados = new Set(
    corridasSemana.map(item => item.data)
  ).size;

  let mediaCorrida = corridas > 0 ? total / corridas : 0;

  resultado.innerHTML = `
    <div class="card destaque-home">
      <small>Semana pesquisada</small>

      <h2>${formatarMoeda(total)}</h2>

      <p>
        ${formatarData(chaveDataLocal(inicioSemana))}
        até
        ${formatarData(chaveDataLocal(fimSemana))}
      </p>

      <p>🚗 Corridas: ${corridas}</p>
      <p>📆 Dias trabalhados: ${diasTrabalhados}</p>
      <p>📈 Média por corrida: ${formatarMoeda(mediaCorrida)}</p>
    </div>
  `;

  if (corridasSemana.length === 0) {
    resultado.innerHTML += `
      <div class="card">
        Nenhuma corrida encontrada nessa semana.
      </div>
    `;

    return;
  }

  corridasSemana.sort((a, b) => new Date(b.data) - new Date(a.data));

  corridasSemana.forEach(item => {
    resultado.innerHTML += `
      <div class="card">
        <h3>🚗 ${item.nome}</h3>

        <p>📅 ${formatarData(item.data)}</p>
        <p>💰 ${formatarMoeda(item.valor)}</p>
        <p>🛣️ ${item.corridas || 0} corridas</p>
        <p>🏷️ ${item.origem || "Sem origem"}</p>
      </div>
    `;
  });
}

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

  let diasComGastos = new Set();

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
    diasComGastos.add(item.data);
  }

});

let divisorGastos =
  diasComGastos.size > 0
    ? Math.min(diasComGastos.size, 30)
    : 30;

let mediaDiariaGastos =
  totalGastos30Dias / divisorGastos;

  let mediaSemanalGanhos =
    mediaDiariaGanhos * 7;

  let mediaSemanalGastos =
    mediaDiariaGastos * 7;
   

  let metaConservadora =
    mediaSemanalGanhos + mediaSemanalGastos;

  let metaRecomendada =
    (mediaSemanalGanhos * 1.10) + mediaSemanalGastos;

  let metaDesafio =
    (mediaSemanalGanhos * 1.20) + mediaSemanalGastos;

  metaConservadoraAtual =
    Math.round(metaConservadora);

  metaRecomendadaAtual =
    Math.round(metaRecomendada);

  metaDesafioAtual =
    Math.round(metaDesafio);

  valorEl.innerText =
    "Escolha sua meta real:";

  textoEl.innerHTML =
  `Baseada em ${divisorGastos} dia(s) com gastos registrados.`;

let gastosInfo =
  document.getElementById("metaGastosConsiderados");

if (gastosInfo) {
  gastosInfo.innerText =
    `💸 Gastos considerados: ${formatarMoeda(mediaSemanalGastos)}`;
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

function gerarCodigoGrupo() {
  const caracteres = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let codigo = "MMS-";

  for (let i = 0; i < 5; i++) {
    codigo += caracteres.charAt(
      Math.floor(Math.random() * caracteres.length)
    );
  }

  return codigo;
}
async function criarGrupo() {
  if (!usuarioAtual) {
    alert("Faça login primeiro");
    return;
  }

  let nome = document
    .getElementById("novoGrupo")
    .value
    .trim();

  if (!nome) {
    alert("Digite o nome do grupo");
    return;
  }
  let codigoConvite = gerarCodigoGrupo();

  try {
    let grupoRef = await addDoc(
      collection(db, "grupos"),
      
       {
  nome,
  codigoConvite,
  privado: true,
  donoUid: usuarioAtual.uid,
        donoEmail: usuarioAtual.email,
        criadoEm: serverTimestamp(),
        membros: [
          {
            uid: usuarioAtual.uid,
            email: usuarioAtual.email,
            papel: "dono"
          }
        ]
      }
    );

    await updateDoc(
      doc(db, "usuarios", usuarioAtual.uid),
   {
  grupoId: grupoRef.id,
  grupoNome: nome,
  papelGrupo: "dono",
  codigoConviteGrupo: codigoConvite
}
    );

    dadosUsuario.grupoId = grupoRef.id;
    dadosUsuario.grupoNome = nome;
    dadosUsuario.papelGrupo = "dono";

    carregarGrupo();

    alert("👥 Grupo criado com sucesso!");
  } catch (erro) {
    console.error(erro);
    alert("Erro ao criar grupo");
  }
}
async function buscarGrupo() {

 let campoBusca =
  document.getElementById("buscarGrupoNome") ||
  document.getElementById("codigoGrupo");

let nome = campoBusca.value.trim();

  if (!nome) {
    alert("Digite o nome do grupo");
    return;
  }

  let resultado =
    document.getElementById(
      "resultadoBuscaGrupo"
    );

  try {

    let snapshot =
      await getDocs(
        collection(db, "grupos")
      );

    let grupoEncontrado = null;
    let grupoId = null;

    snapshot.forEach(docSnap => {

      let grupo = docSnap.data();

      if (
        grupo.nome &&
        grupo.nome.toLowerCase() ===
        nome.toLowerCase()
      ) {
        grupoEncontrado = grupo;
        grupoId = docSnap.id;
      }

    });

    if (!grupoEncontrado) {

      resultado.innerHTML = `
        <p>❌ Grupo não encontrado</p>
      `;

      return;
    }

    let jaParticipa =
  dadosUsuario &&
  dadosUsuario.grupoId === grupoId;

resultado.innerHTML = `
  <div class="card">
    <h3>👥 ${grupoEncontrado.nome}</h3>

    <p>
      Dono:
      ${grupoEncontrado.donoEmail}
    </p>

    ${
      jaParticipa
        ? `
          <p>
            ✅ Você já participa deste grupo.
          </p>
        `
        : `
          <button
            onclick="solicitarEntradaGrupo('${grupoId}')"
          >
            📨 Solicitar Entrada
          </button>
        `
    }
  </div>
`;

  } catch (erro) {

    console.error(erro);

    resultado.innerHTML = `
      <p>Erro ao buscar grupo</p>
    `;
  }
}

function entrarGrupo() {
  buscarGrupo();
}

window.entrarGrupo = entrarGrupo;
async function solicitarEntradaGrupo(
  grupoId
) {

  if (!usuarioAtual) {
    alert("Faça login primeiro");
    return;
  }

  try {

    let grupoRef =
      doc(db, "grupos", grupoId);

    let grupoSnap =
      await getDoc(grupoRef);

    let grupo =
      grupoSnap.data();

    let solicitacoes =
      grupo.solicitacoes || [];

    let existe =
      solicitacoes.some(
        item =>
          item.uid === usuarioAtual.uid
      );

    if (existe) {
      alert(
        "Você já solicitou entrada."
      );
      return;
    }

   solicitacoes.push({
  uid: usuarioAtual.uid,
  email: usuarioAtual.email,
  status: "pendente",
  grupoNome: grupo.nome,
  criadoEm: new Date()
});

    await updateDoc(
      grupoRef,
      {
        solicitacoes
      }
    );

    alert(
      "📨 Solicitação enviada!"
    );

  } catch (erro) {

    console.error(erro);

    alert(
      "Erro ao enviar solicitação"
    );
  }
}

async function carregarGrupo() {
  let nomeGrupo =
    document.getElementById("nomeGrupo");

  let statusGrupo =
    document.getElementById("statusGrupo");

  let listaGrupo =
    document.getElementById("listaGrupo");

  let campoNovoGrupo =
    document.getElementById("novoGrupo");

    let btnSairGrupo =
  document.getElementById("btnSairGrupo");
  let cardSolicitacoesGrupo =
  document.getElementById("cardSolicitacoesGrupo");

let listaSolicitacoesGrupo =
  document.getElementById("listaSolicitacoesGrupo");

let btnCompartilharGrupo =
  document.getElementById("btnCompartilharGrupo");
  if (!nomeGrupo) return;

  if (
    dadosUsuario &&
    dadosUsuario.grupoNome
  ) {
    nomeGrupo.innerText =
      dadosUsuario.grupoNome;
let grupoRef =
  doc(db, "grupos", dadosUsuario.grupoId);

let grupoSnap =
  await getDoc(grupoRef);

if (grupoSnap.exists()) {

  let grupo =
    grupoSnap.data();

  dadosUsuario.membrosGrupo =
    grupo.membros || [];

}
    if (statusGrupo) {
      statusGrupo.innerText =
        dadosUsuario.papelGrupo === "dono"
        
          ? "👑 Você é o dono deste grupo."
          : "👥 Você participa deste grupo.";
    }

    if (campoNovoGrupo) {
      campoNovoGrupo.style.display = "none";
    }
    if (btnSairGrupo) {
  btnSairGrupo.style.display = "block";
}
if (btnCompartilharGrupo) {
  btnCompartilharGrupo.style.display = "block";
}

    let botaoCriar =
      document.querySelector("button[onclick='criarGrupo()']");

    if (botaoCriar) {
      botaoCriar.style.display = "none";
    }

    if (listaGrupo) {

  listaGrupo.innerHTML = "";

  let membros = dadosUsuario.membrosGrupo || [];

  membros.forEach(membro => {

    listaGrupo.innerHTML += `
      <li>

        ${membro.papel === "dono" ? "👑" : "👤"}
        ${membro.email}

        <br>

        <small>
          ${
            membro.papel === "dono"
              ? "Dono do grupo"
              : "Membro"
          }
        </small>

      </li>
    `;
  });

}
    if (
  cardSolicitacoesGrupo &&
  listaSolicitacoesGrupo &&
  dadosUsuario.papelGrupo === "dono"
) {
  cardSolicitacoesGrupo.style.display = "block";

  listaSolicitacoesGrupo.innerHTML =
    "Carregando solicitações...";

  carregarSolicitacoesGrupo();
}

  } else {
    nomeGrupo.innerText =
      "Sem grupo";

    if (statusGrupo) {
      statusGrupo.innerText =
        "Você ainda não participa de um grupo.";
    }

    if (campoNovoGrupo) {
      campoNovoGrupo.style.display = "block";
    }
    if (btnSairGrupo) {
  btnSairGrupo.style.display = "none";
}
if (btnCompartilharGrupo) {
  btnCompartilharGrupo.style.display = "none";
}

if (grupo.eventos) {

  document.getElementById("metaDesafioGrupo").value =
    grupo.eventos.desafio || "";

  document.getElementById("descricaoCampeonatoGrupo").value =
    grupo.eventos.campeonato || "";

  document.getElementById("premiacaoGrupo").value =
    grupo.eventos.premiacao || "";

}
 
    let botaoCriar =
      document.querySelector("button[onclick='criarGrupo()']");

    if (botaoCriar) {
      botaoCriar.style.display = "block";
    }

    if (listaGrupo) {
      listaGrupo.innerHTML =
        "<li>Nenhum membro</li>";
    }
  }
  carregarExplorarGrupos();
}

async function carregarExplorarGrupos() {

  let lista =
    document.getElementById("listaExplorarGrupos");

  if (!lista) return;

  lista.innerHTML = "Carregando...";

  let gruposSnap =
    await getDocs(collection(db, "grupos"));

  lista.innerHTML = "";

  gruposSnap.forEach(docGrupo => {

    let grupo = docGrupo.data();

    let jaParticipo =
  dadosUsuario &&
  dadosUsuario.grupoId === docGrupo.id;

  if (jaParticipo) return;

    let quantidade =
      (grupo.membros || []).length;
      let dono =
  grupo.donoNome ||
  grupo.donoEmail ||
  "Administrador";

    lista.innerHTML += `


      <div class="card-grupo-publico">

        <h3>🏆 ${grupo.nome}</h3>

        <p>
  👑 ${dono}
</p>

        <p>
          👥 ${quantidade} membros
        </p>

      ${
  jaParticipo
    ? `<p>✅ Você já participa deste grupo.</p>`
    : `
      <button onclick="solicitarEntradaGrupo('${docGrupo.id}')">
        📨 Solicitar Entrada
      </button>
    `
}
      </div>

    `;

  });

}
async function sairDoGrupo() {
  if (!usuarioAtual || !dadosUsuario?.grupoId) {
    alert("Grupo não encontrado.");
    return;
  }

  const confirmar = confirm("Deseja sair deste grupo?");

  if (!confirmar) return;

  try {
    let grupoRef = doc(db, "grupos", dadosUsuario.grupoId);
    let grupoSnap = await getDoc(grupoRef);

   if (!grupoSnap.exists()) {
  await updateDoc(
    doc(db, "usuarios", usuarioAtual.uid),
    {
      grupoId: "",
      grupoNome: "",
      papelGrupo: "",
      codigoConviteGrupo: ""
    }
  );

  dadosUsuario.grupoId = "";
  dadosUsuario.grupoNome = "";
  dadosUsuario.papelGrupo = "";
  dadosUsuario.codigoConviteGrupo = "";
  dadosUsuario.membrosGrupo = [];

  await carregarGrupo();

  alert("Grupo antigo removido da sua conta.");
  return;
}

    let grupo = grupoSnap.data();
    let membros = grupo.membros || [];

    let souDono =
      dadosUsuario.papelGrupo === "dono";

    if (souDono && membros.length > 1) {
      alert(
        "Você é o dono do grupo. Antes de sair, remova os membros ou transfira a liderança."
      );
      return;
    }

   let novosMembros = membros.filter(
  membro => membro.uid !== usuarioAtual.uid
);

if (souDono && membros.length === 1) {
  await deleteDoc(grupoRef);
} else {
  await updateDoc(grupoRef, {
    membros: novosMembros
  });
}

    await updateDoc(
      doc(db, "usuarios", usuarioAtual.uid),
      {
        grupoId: "",
        grupoNome: "",
        papelGrupo: "",
        codigoConviteGrupo: ""
      }
    );

    dadosUsuario.grupoId = "";
    dadosUsuario.grupoNome = "";
    dadosUsuario.papelGrupo = "";
    dadosUsuario.codigoConviteGrupo = "";
    dadosUsuario.membrosGrupo = [];

    carregarGrupo();

    alert("Você saiu do grupo.");
  } catch (erro) {
    console.error(erro);
    alert("Erro ao sair do grupo");
  }
}

window.sairDoGrupo = sairDoGrupo;
async function carregarSolicitacoesGrupo() {

  let lista =
    document.getElementById("listaSolicitacoesGrupo");

  if (!lista || !dadosUsuario?.grupoId) return;

  try {

    let grupoSnap =
      await getDoc(
        doc(db, "grupos", dadosUsuario.grupoId)
      );

    if (!grupoSnap.exists()) return;

    let grupo = grupoSnap.data();

    let solicitacoes =
      grupo.solicitacoes || [];

    if (solicitacoes.length === 0) {
      lista.innerHTML =
        "Nenhuma solicitação pendente.";
      return;
    }

    lista.innerHTML = "";

    solicitacoes.forEach(item => {

      if (item.status !== "pendente") return;

      lista.innerHTML += `
        <div class="item-solicitacao">

          <strong>${item.email}</strong>

          <br>

          <button
            onclick="aceitarSolicitacao('${item.uid}')"
          >
            ✅ Aceitar
          </button>

          <button
            onclick="recusarSolicitacao('${item.uid}')"
          >
            ❌ Recusar
          </button>

        </div>
      `;
    });

  } catch (erro) {

    console.error(erro);

  }

}
async function aceitarSolicitacao(uidSolicitante) {
  if (!usuarioAtual || !dadosUsuario?.grupoId) {
    alert("Grupo não encontrado.");
    return;
  }

  try {
    let grupoRef = doc(db, "grupos", dadosUsuario.grupoId);
    let grupoSnap = await getDoc(grupoRef);

 if (!grupoSnap.exists()) {
  await updateDoc(
    doc(db, "usuarios", usuarioAtual.uid),
    {
      grupoId: "",
      grupoNome: "",
      papelGrupo: "",
      codigoConviteGrupo: ""
    }
  );

  dadosUsuario.grupoId = "";
  dadosUsuario.grupoNome = "";
  dadosUsuario.papelGrupo = "";
  dadosUsuario.codigoConviteGrupo = "";
  dadosUsuario.membrosGrupo = [];

  carregarGrupo();

  alert("Grupo antigo removido da sua conta.");
  return;
}

    let grupo = grupoSnap.data();

    let solicitacoes = grupo.solicitacoes || [];
    let membros = grupo.membros || [];

    let solicitacao = solicitacoes.find(
      item => item.uid === uidSolicitante
    );

    if (!solicitacao) {
      alert("Solicitação não encontrada.");
      return;
    }

    let jaMembro = membros.some(
      membro => membro.uid === uidSolicitante
    );

    if (!jaMembro) {
      membros.push({
        uid: solicitacao.uid,
        email: solicitacao.email,
        papel: "membro"
      });
    }

    let novasSolicitacoes = solicitacoes.filter(
      item => item.uid !== uidSolicitante
    );

    await updateDoc(grupoRef, {
      membros,
      solicitacoes: novasSolicitacoes
    });

    await updateDoc(doc(db, "usuarios", uidSolicitante), {
      grupoId: dadosUsuario.grupoId,
      grupoNome: grupo.nome,
      papelGrupo: "membro"
    });

    carregarGrupo();

    alert("✅ Solicitação aceita!");
  } catch (erro) {
    console.error(erro);
    alert("Erro ao aceitar solicitação.");
  }
}

window.aceitarSolicitacao = aceitarSolicitacao;
async function recusarSolicitacao(uidSolicitante) {
  if (!usuarioAtual || !dadosUsuario?.grupoId) {
    alert("Grupo não encontrado.");
    return;
  }

  try {
    let grupoRef = doc(db, "grupos", dadosUsuario.grupoId);
    let grupoSnap = await getDoc(grupoRef);

    if (!grupoSnap.exists()) {
      alert("Grupo não encontrado.");
      return;
    }

    let grupo = grupoSnap.data();
    let solicitacoes = grupo.solicitacoes || [];

    let novasSolicitacoes = solicitacoes.filter(
      item => item.uid !== uidSolicitante
    );

    await updateDoc(grupoRef, {
      solicitacoes: novasSolicitacoes
    });

    carregarGrupo();

    alert("❌ Solicitação recusada.");
  } catch (erro) {
    console.error(erro);
    alert("Erro ao recusar solicitação.");
  }
}

window.recusarSolicitacao = recusarSolicitacao;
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

  formulario.style.display =
    formulario.style.display === "none" ? "block" : "none";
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

  if (!valor || valor <= 0) {
    alert("Digite um valor válido");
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
          uid: usuarioAtual.uid,
          email: usuarioAtual.email,
          criadoEm: serverTimestamp()
        }
      );

      alert("💰 Gasto salvo!");

    }

    limparFormularioGasto();

    await carregarGastosFirebase();

  } catch (erro) {

    console.error("Erro ao salvar gasto:", erro);

    alert("Erro ao salvar gasto.");
  }
}
function limparFormularioGasto() {
  document.getElementById("valorGasto").value = "";
  document.getElementById("dataGasto").value = "";
  document.getElementById("descricaoGasto").value = "";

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

  editandoGastoId = id;

  let formulario =
    document.getElementById("formularioGasto");

  if (formulario) {
    formulario.style.display = "block";
  }
}
async function excluirGasto(id) {
  if (!confirm("Deseja excluir este gasto?")) return;

  try {
    await deleteDoc(
      doc(db, "gastos", id)
    );

    await carregarGastosFirebase();

    alert("🗑️ Gasto excluído!");
  } catch (erro) {
    console.error("Erro ao excluir gasto:", erro);
    alert("Erro ao excluir gasto.");
  }
}
async function carregarGastosFirebase() {
  if (!usuarioAtual) return;
  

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

    atualizarGastos();

  } catch (erro) {

    console.error(
      "Erro ao carregar gastos:",
      erro
    );

  }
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


async function carregarCustosFixos() {

  if (!usuarioAtual) return;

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

    atualizarCardCustosFixos();

  } catch (erro) {

    console.error(
      "Erro ao carregar custos fixos:",
      erro
    );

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

function calcularMediaDiariaFaturamento30Dias() {

  if (!Array.isArray(corridasFirebase)) {
    return 0;
  }

  const hoje = new Date();
  hoje.setHours(23, 59, 59, 999);

  const inicioPeriodo = new Date(hoje);
  inicioPeriodo.setDate(
    inicioPeriodo.getDate() - 29
  );
  inicioPeriodo.setHours(0, 0, 0, 0);


  const faturamentoPorDia = {};


  corridasFirebase.forEach(corrida => {

    if (
  !usuarioAtual ||
  corrida.uid !== usuarioAtual.uid
) {
  return;
}



    if (!corrida.data) return;

    // Datas do MMS são tratadas localmente.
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


  const valoresDias =
    Object.values(faturamentoPorDia)
      .filter(valor => valor > 0);


  if (valoresDias.length === 0) {
    return 0;
  }


  const faturamentoTotal =
    valoresDias.reduce(
      (total, valor) => total + valor,
      0
    );

console.log(
  "📊 DIAGNÓSTICO MÉDIA 30 DIAS",
  {
    inicioPeriodo:
      inicioPeriodo.toLocaleDateString("pt-BR"),

    hoje:
      hoje.toLocaleDateString("pt-BR"),

    faturamentoPorDia,

    diasComFaturamento:
      valoresDias.length,

    faturamentoTotal,

    media:
      faturamentoTotal / valoresDias.length
  }
);
  return (
    faturamentoTotal /
    valoresDias.length
  );

}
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


  console.log(
    "📅 FREQUÊNCIA DE TRABALHO:",
    {
      diasTrabalhados:
        diasTrabalhados.size,

      periodoAnalisado:
        30,

      frequencia,

      percentual:
        `${Math.round(
          frequencia * 100
        )}%`
    }
  );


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


  if (ritmoGeralNecessario > 0) {

    htmlRitmoGeral = `
      <div class="custo-fixo-ritmo-geral">

        <span class="ritmo-geral-titulo">
          🎯 Ritmo geral dos compromissos
        </span>

        <strong>
          ${formatarMoeda(
            ritmoGeralNecessario
          )}/dia trabalhado
        </strong>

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

        ultimoPagamentoEm:
          serverTimestamp(),

        atualizadoEm:
          serverTimestamp()
      }
    );


    // ==============================
    // 5. ATUALIZA A TELA
    // ==============================

    await carregarCustosFixos();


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

    await carregarCustosFixos();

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

    await carregarCustosFixos();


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
 

let totais = {
  combustivel: 0,
  manutencao: 0,
  alimentacao: 0,
  lavagem: 0,
  pedagio: 0,
  outros: 0
};

const nomesCategoriasGastos = {
  combustivel: "⛽ Combustível",
  manutencao: "🔧 Manutenção",
  alimentacao: "🍔 Alimentação",
  lavagem: "🧽 Lavagem",
  pedagio: "🛣️ Pedágio",
  outros: "📦 Outros"
};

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

 


  let gastoCombustivel = document.getElementById("gastoCombustivel");
  let rankingCategoriasGastos =document.getElementById("rankingCategoriasGastos");
  let gastoManutencao = document.getElementById("gastoManutencao");
  let gastoAlimentacao = document.getElementById("gastoAlimentacao");
  let gastoLavagem = document.getElementById("gastoLavagem");
  let gastoPedagio = document.getElementById("gastoPedagio");
  let gastoOutros = document.getElementById("gastoOutros");
  let gastoTotal = document.getElementById("gastoTotal");
  let gastoFaturamento = document.getElementById("gastoFaturamento");
  let gastoLucro = document.getElementById("gastoLucro");
  let gastoPercentualTexto = document.getElementById("gastoPercentualTexto");
  let lucroPercentualSelo =document.getElementById("lucroPercentualSelo");
  let listaGastos = document.getElementById("listaGastos");
  let insightGastos = document.getElementById("insightGastos");
  let insightEconomia =document.getElementById("insightEconomia");

  if (gastoCombustivel) gastoCombustivel.innerText = formatarMoeda(totais.combustivel);
  if (gastoManutencao) gastoManutencao.innerText = formatarMoeda(totais.manutencao);
  if (gastoAlimentacao) gastoAlimentacao.innerText = formatarMoeda(totais.alimentacao);
  if (gastoLavagem) gastoLavagem.innerText = formatarMoeda(totais.lavagem);
  if (gastoPedagio) gastoPedagio.innerText = formatarMoeda(totais.pedagio);
  if (gastoOutros) gastoOutros.innerText = formatarMoeda(totais.outros);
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

  if (insightGastos) {
    insightGastos.innerHTML = `
      📊 Gastos representam
      <strong>${percentualGastos}%</strong>
      do faturamento.

      <br><br>

      🔥 Maior gasto:
      <strong>${maiorCategoria}</strong>

      <br><br>

      💰 Total gasto:
      <strong>${formatarMoeda(totalGastos)}</strong>
    `;
  }

  if (gastoFaturamento) {
    gastoFaturamento.innerText =
      formatarMoeda(faturamentoPeriodo);
  }

  if (gastoLucro) {
    gastoLucro.innerText =
      formatarMoeda(lucroLiquido);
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

let gastosMesAnterior = gastos.filter(gasto => {
  if (!gasto.data) return false;

  let dataGasto =
    new Date(gasto.data + "T00:00:00");

  return (
    dataGasto.getMonth() === mesAnterior &&
    dataGasto.getFullYear() === anoAnterior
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

let metaGastosSalva =
  Number(localStorage.getItem("metaGastosMMS") || 0);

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
if (listaGastos) {

  if (gastosFiltrados.length === 0) {

    listaGastos.innerHTML =
      "<p>Nenhum gasto registrado neste período.</p>";

  } else {

    // AGRUPA OS GASTOS POR DIA
    let gastosPorDia = {};

    gastosFiltrados.forEach(gasto => {

      if (!gasto.data) return;

      if (!gastosPorDia[gasto.data]) {
        gastosPorDia[gasto.data] = [];
      }

      gastosPorDia[gasto.data].push(gasto);

    });


    // ORDENA AS DATAS DA MAIS RECENTE PARA A MAIS ANTIGA
    let datasOrdenadas =
  Object.keys(gastosPorDia)
    .sort((a, b) =>
      new Date(b + "T00:00:00") -
      new Date(a + "T00:00:00")
    );


// MOSTRA 3 DIAS OU O HISTÓRICO COMPLETO
let datasVisiveis =
  historicoGastosExpandido
    ? datasOrdenadas
    : datasOrdenadas.slice(0, 3);


listaGastos.innerHTML =
  datasVisiveis.map(data => {

        let gastosDia =
          gastosPorDia[data];


        let totalDia =
          gastosDia.reduce(
            (soma, gasto) =>
              soma + Number(gasto.valor || 0),
            0
          );


        let itensDia =
          gastosDia.map(gasto => {

            let nomeCategoria =
  nomesCategoriasGastos[gasto.categoria] ||
  gasto.categoria;


      return `
  <div class="gasto-dia-item">

    <div class="gasto-dia-info">
      <strong>
        ${nomeCategoria}
      </strong>

      ${
        gasto.descricao
          ? `<small>${gasto.descricao}</small>`
          : ""
      }
    </div>

    <div class="gasto-dia-direita">

      <span class="gasto-dia-valor">
        ${formatarMoeda(gasto.valor || 0)}
      </span>

      <div class="gasto-dia-acoes">

        <button
          type="button"
          class="gasto-btn-editar"
          onclick="editarGasto('${gasto.id}')"
          title="Editar gasto"
        >
          ✏️
        </button>

        <button
          type="button"
          class="gasto-btn-excluir"
          onclick="excluirGasto('${gasto.id}')"
          title="Excluir gasto"
        >
          🗑️
        </button>

      </div>

    </div>

  </div>
`;

               })
      .join("");


        return `
          <div class="gasto-dia-card">

            <div class="gasto-dia-topo">

              <div>
                <small>📅 DIA</small>

                <strong>
                  ${formatarData(data)}
                </strong>
              </div>

              <div class="gasto-dia-total">

                <small>Total do dia</small>

                <strong>
                  ${formatarMoeda(totalDia)}
                </strong>

              </div>

            </div>

            <div class="gasto-dia-lista">
              ${itensDia}
            </div>

          </div>
        `;

      })
      .join("");


    // BOTÃO PARA EXPANDIR O HISTÓRICO
    if (datasOrdenadas.length > 3) {

      listaGastos.innerHTML += `
        <button
          type="button"
          class="btn-historico-gastos"
          onclick="alternarHistoricoGastos()"
        >
          ${
            historicoGastosExpandido
              ? "▲ Mostrar somente recentes"
              : "▼ Ver histórico completo"
          }
        </button>
      `;

    }

  }
}
}

function alternarHistoricoGastos() {

  historicoGastosExpandido =
    !historicoGastosExpandido;

  atualizarGastos();

}
function salvarMetaGastos() {

  let input =
    document.getElementById("inputMetaGastos");

  if (!input) return;

  let valor =
    Number(input.value || 0);

  localStorage.setItem(
    "metaGastosMMS",
    valor
  );

  atualizarGastos();

}
function setValorRapido(valor) {
  let valorInput = document.getElementById("valor");

  if (valorInput) {
    valorInput.value = valor;
  }
}
async function carregarEventosGrupo() {
  if (!dadosUsuario?.grupoId) return;

  let grupoRef =
    doc(db, "grupos", dadosUsuario.grupoId);

  let grupoSnap =
    await getDoc(grupoRef);

  if (!grupoSnap.exists()) return;

  let grupo =
    grupoSnap.data();

  let titulo =
    document.getElementById("tituloDesafioGrupo");

  let descricao =
    document.getElementById("descricaoDesafioGrupo");

  let premio =
    document.getElementById("metaDesafioGrupo");

  let visual =
    document.getElementById("visualDesafioGrupo");

  if (titulo) titulo.value = grupo.desafioTitulo || "";
  if (descricao) descricao.value = grupo.campeonatoDescricao || "";
  if (premio) premio.value = grupo.premiacao || "";

  if (visual) {
    if (
      grupo.desafioTitulo ||
      grupo.campeonatoDescricao ||
      grupo.premiacao
    ) {
      visual.innerHTML = `
        <strong>🔥 Evento ativo</strong><br><br>

        🎯 <strong>Desafio:</strong><br>
        ${grupo.desafioTitulo || "Sem desafio definido"}<br><br>

        🏆 <strong>Campeonato:</strong><br>
        ${grupo.campeonatoDescricao || "Sem campeonato definido"}<br><br>

        🎁 <strong>Premiação:</strong><br>
        ${grupo.premiacao || "Sem premiação definida"}
      `;
    } else {
      visual.innerHTML =
        "Nenhum desafio ativo.";
    }
  }
}
async function salvarDesafioGrupo() {
  if (!usuarioAtual || !dadosUsuario?.grupoId) {
    alert("Grupo não encontrado.");
    return;
  }

  if (dadosUsuario.papelGrupo !== "dono") {
    alert("Apenas o dono do grupo pode editar.");
    return;
  }

  let titulo =
    document.getElementById("tituloDesafioGrupo").value.trim();

  let campeonato =
    document.getElementById("descricaoDesafioGrupo").value.trim();

  let premiacao =
    document.getElementById("metaDesafioGrupo").value.trim();

  try {
    await updateDoc(
      doc(db, "grupos", dadosUsuario.grupoId),
      {
        desafioTitulo: titulo,
        campeonatoDescricao: campeonato,
        premiacao: premiacao,
        eventosAtualizadosEm: new Date()
      }
    );

    alert("🎯 Eventos do grupo salvos!");
    carregarEventosGrupo();

  } catch (erro) {
    console.error(erro);
    alert("Erro ao salvar eventos.");
  }
}

window.salvarDesafioGrupo = salvarDesafioGrupo;

function compartilharGrupo() {
  if (!dadosUsuario || !dadosUsuario.grupoNome) {
    alert("Você ainda não está em um grupo.");
    return;
  }

 let mensagem =
`🏆 ENTRE PARA O NOSSO GRUPO NO MMS!

🚗 Grupo:
${dadosUsuario.grupoNome}

Aqui nós acompanhamos:

🥇 Ranking Financeiro
🎯 Desafios do Grupo
🏆 Campeonato Semanal
🎁 Premiações

📲 Como entrar:

1️⃣ Abra o MMS
2️⃣ Vá até a aba "Grupo"
3️⃣ Pesquise por:

👉 ${dadosUsuario.grupoNome}

4️⃣ Clique em:
📨 Solicitar Entrada

🔥 Espero você no ranking!`;

}


window.compartilharGrupo = compartilharGrupo;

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
window.abrirTela = abrirTela;
window.resetSemana = resetSemana;
window.excluirCorrida = excluirCorrida;
window.editarCorrida = editarCorrida;
window.aprovarUsuario = aprovarUsuario;
window.bloquearUsuario = bloquearUsuario;
window.tornarAdmin = tornarAdmin;
window.salvarMeta = salvarMeta;
window.criarGrupo = criarGrupo;
window.excluirConta = excluirConta;
window.removerAdmin = removerAdmin;
window.baixarBackup = baixarBackup;
window.pesquisarSemanaHistorico = pesquisarSemanaHistorico;
window.usarMetaRecomendada = usarMetaRecomendada;
window.usarMetaConservadora =usarMetaConservadora;
window.usarMetaDesafio =usarMetaDesafio;
window.abrirFormularioGasto =abrirFormularioGasto;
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
window.alternarJornadaMMS = alternarJornadaMMS;
window.alternarJornadaMMS = alternarJornadaMMS;
window.adicionarJornadaManual = adicionarJornadaManual;
window.salvarJornadaManualHistorico =
  salvarJornadaManualHistorico;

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
  window.editarJornadaMMS =
  editarJornadaMMS;

window.excluirJornadaMMS =
  excluirJornadaMMS;
  window.alternarHistoricoGastos =
  alternarHistoricoGastos;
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
  window.mudarSubabaGastos =
  mudarSubabaGastos;