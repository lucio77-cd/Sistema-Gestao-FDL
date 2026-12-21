import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { iniciarNavegacao, ABAS, abasOcultas, guardarAbasOcultas } from "./nav.js";
import { mostrarToast } from "./toast.js";
import { getThemePreference, setThemePreference } from "./theme.js";
import { doc, updateDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

iniciarNavegacao();

document.querySelectorAll('input[name="tema-sistema"]').forEach((input) => {
  input.checked = input.value === getThemePreference();
  input.addEventListener("change", () => {
    if (!input.checked) return;
    setThemePreference(input.value);
    mostrarToast("Aparência atualizada.", "ok");
  });
});

let estabelecimentoAtual = null;

protegerPagina(({ estabelecimento }) => {
  estabelecimentoAtual = estabelecimento;
  document.getElementById("nome-estabelecimento").textContent = estabelecimento.nome;
  document.getElementById("nome-input").value = estabelecimento.nome;
  document.getElementById("dias-alerta-input").value = estabelecimento.diasAlertaPadrao ?? 3;
  montarAbas();
});

// ---------- Abas ativas / desativadas ----------
function montarAbas() {
  const lista = document.getElementById("abas-lista");
  const ocultas = new Set(Array.isArray(estabelecimentoAtual?.abasOcultas) ? estabelecimentoAtual.abasOcultas : abasOcultas());
  lista.replaceChildren(...ABAS.map((aba) => {
    const linha = document.createElement("div");
    linha.className = "aba-linha";
    const rotulo = document.createElement("span");
    rotulo.className = "aba-nome";
    rotulo.textContent = aba.rotulo;
    const chave = document.createElement("label");
    chave.className = "switch";
    chave.innerHTML = '<input type="checkbox"><span class="switch-trilho" aria-hidden="true"></span>';
    const entrada = chave.querySelector("input");
    entrada.checked = !ocultas.has(aba.id);
    entrada.setAttribute("aria-label", `${aba.rotulo}: ${entrada.checked ? "ativa" : "desativada"}`);
    entrada.addEventListener("change", () => alternarAba(aba, entrada));
    chave.append(rotulo);
    linha.append(chave);
    return linha;
  }));
}

async function alternarAba(aba, entrada) {
  const ocultas = new Set(abasOcultas());
  if (entrada.checked) ocultas.delete(aba.id); else ocultas.add(aba.id);
  const lista = ABAS.map((a) => a.id).filter((id) => ocultas.has(id));
  entrada.setAttribute("aria-label", `${aba.rotulo}: ${entrada.checked ? "ativa" : "desativada"}`);
  guardarAbasOcultas(lista); // o menu já muda agora
  try {
    await updateDoc(doc(db, "estabelecimentos", estabelecimentoAtual.id), { abasOcultas: lista });
    estabelecimentoAtual.abasOcultas = lista;
    mostrarToast(entrada.checked ? `${aba.rotulo} ativada.` : `${aba.rotulo} desativada.`, "ok");
  } catch (erro) {
    console.error(erro);
    mostrarToast("Mudou só neste aparelho. Para valer em todos, publique as regras do Firestore.", "erro");
  }
}

document.getElementById("btn-salvar-config").addEventListener("click", async () => {
  if (!estabelecimentoAtual) {
    mostrarToast("Aguarde o carregamento das configurações.", "erro");
    return;
  }

  const nome = document.getElementById("nome-input").value.trim();
  const diasTexto = document.getElementById("dias-alerta-input").value.trim();
  const diasAlertaPadrao = Number(diasTexto);

  if (!nome || nome.length > 120) {
    mostrarToast("Informe um nome de estabelecimento com até 120 caracteres.", "erro");
    document.getElementById("nome-input").focus();
    return;
  }
  if (diasTexto === "" || !Number.isInteger(diasAlertaPadrao) || diasAlertaPadrao < 0 || diasAlertaPadrao > 365) {
    mostrarToast("O prazo de alerta deve ser um número inteiro entre 0 e 365 dias.", "erro");
    document.getElementById("dias-alerta-input").focus();
    return;
  }

  const botao = document.getElementById("btn-salvar-config");
  botao.disabled = true;
  try {
    await updateDoc(doc(db, "estabelecimentos", estabelecimentoAtual.id), {
      nome,
      diasAlertaPadrao,
    });
    document.getElementById("nome-estabelecimento").textContent = nome;
    mostrarToast("Configurações salvas.", "ok");
  } catch (erro) {
    console.error(erro);
    mostrarToast("Não foi possível salvar. Tente novamente.", "erro");
  } finally {
    botao.disabled = false;
  }
});
