import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  query,
  where,
  limit,
  getDocs,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

async function obterEstabelecimento(uid) {
  const ref = collection(db, "estabelecimentos");
  const q = query(ref, where("ownerId", "==", uid), limit(2));
  const snap = await getDocs(q);

  if (snap.empty) {
    const erro = new Error(
      "Nenhum estabelecimento foi encontrado para esta conta. Por segurança, o sistema não criará outro automaticamente, pois isso pode ocultar os dados de um estabelecimento já existente. Verifique o vínculo ownerId/UID antes de qualquer criação."
    );
    erro.code = "estabelecimento/nao-encontrado";
    throw erro;
  }

  if (snap.size > 1) {
    const erro = new Error(
      "Mais de um estabelecimento está vinculado a esta conta. O carregamento foi interrompido para evitar selecionar o estabelecimento errado."
    );
    erro.code = "estabelecimento/vinculo-duplicado";
    throw erro;
  }

  const estabelecimentoDoc = snap.docs[0];
  return { id: estabelecimentoDoc.id, ...estabelecimentoDoc.data() };
}

// Abas desativadas em Configurações valem para todos os aparelhos: o valor salvo
// no estabelecimento é copiado para cá e o menu se atualiza se mudou.
function sincronizarAbas(lista) {
  if (!Array.isArray(lista)) return;
  const novo = JSON.stringify(lista.filter((x) => typeof x === "string"));
  try {
    if (localStorage.getItem("fdl-abas-ocultas") === novo) return;
    localStorage.setItem("fdl-abas-ocultas", novo);
    window.dispatchEvent(new Event("fdl:abas"));
  } catch { /* sem armazenamento: o menu usa o padrão */ }
}

export function protegerPagina(callback) {
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      const destino = `${window.location.pathname}${window.location.search}`;
      window.location.href = `login.html?returnTo=${encodeURIComponent(destino)}`;
      return;
    }
    try {
      const estabelecimento = await obterEstabelecimento(user.uid);
      sincronizarAbas(estabelecimento.abasOcultas);
      await callback({ user, estabelecimento });
      // Aviso de novidades (só nas 3 primeiras entradas de cada aparelho).
      // Carregado sob demanda e nunca atrapalha a página se falhar.
      import("./novidades.js").then(m => m.mostrarNovidades()).catch(() => {});
    } catch (erro) {
      console.error("Falha ao carregar a página:", erro);
      mostrarErroCarregamento(erro);
    }
  });
}

function mostrarErroCarregamento(erro) {
  const main = document.querySelector("main");
  if (!main) return;

  main.querySelector("[data-erro-carregamento]")?.remove();

  const painel = document.createElement("section");
  painel.className = "painel";
  painel.dataset.erroCarregamento = "true";
  painel.style.borderColor = "var(--vencido)";

  const titulo = document.createElement("h2");
  titulo.style.marginTop = "0";
  titulo.style.color = "var(--vencido)";
  titulo.textContent = "Não foi possível carregar";

  const descricao = document.createElement("p");
  descricao.className = "legenda";
  descricao.textContent = "O sistema interrompeu o carregamento para proteger os dados existentes.";

  const detalhe = document.createElement("pre");
  detalhe.className = "rodape-token";
  detalhe.style.whiteSpace = "pre-wrap";
  detalhe.textContent = (erro && erro.message) || String(erro);

  painel.append(titulo, descricao, detalhe);
  main.prepend(painel);
}

export async function sair() {
  await signOut(auth);
  window.location.href = "login.html";
}
