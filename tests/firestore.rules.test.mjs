import { readFileSync } from "node:fs";
import {
  after, afterEach, before, beforeEach, describe, it
} from "node:test";
import {
  assertFails, assertSucceeds, initializeTestEnvironment
} from "@firebase/rules-unit-testing";
import {
  Timestamp, collection, deleteDoc, doc, getDoc, getDocs,
  query, setDoc, updateDoc, where
} from "firebase/firestore";

const PROJECT_ID = "demo-fdl-rules";
let testEnv;

const estabelecimentoA = {
  id: "estabelecimento-a",
  ownerId: "usuario-a",
  nome: "Estabelecimento A"
};
const estabelecimentoB = {
  id: "estabelecimento-b",
  ownerId: "usuario-b",
  nome: "Estabelecimento B"
};

function usuarioA() {
  return testEnv.authenticatedContext("usuario-a").firestore();
}

function usuarioB() {
  return testEnv.authenticatedContext("usuario-b").firestore();
}

async function prepararDadosBase() {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "estabelecimentos", estabelecimentoA.id), estabelecimentoA);
    await setDoc(doc(db, "estabelecimentos", estabelecimentoB.id), estabelecimentoB);
    await setDoc(doc(db, "produtos", "produto-a"), {
      estabelecimentoId: estabelecimentoA.id,
      nome: "Produto A",
      ativo: true
    });
    await setDoc(doc(db, "produtos", "produto-b"), {
      estabelecimentoId: estabelecimentoB.id,
      nome: "Produto B",
      ativo: true
    });
  });
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync("firestore.rules", "utf8") }
  });
});

beforeEach(async () => {
  await prepararDadosBase();
});

afterEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  await testEnv.cleanup();
});

describe("isolamento por estabelecimento", () => {
  it("permite ao proprietário ler seus próprios dados", async () => {
    const db = usuarioA();
    await assertSucceeds(getDoc(doc(db, "produtos", "produto-a")));
    await assertSucceeds(getDoc(doc(db, "estabelecimentos", estabelecimentoA.id)));
  });

  it("impede leitura de dados de outro estabelecimento", async () => {
    const db = usuarioA();
    await assertFails(getDoc(doc(db, "produtos", "produto-b")));
    await assertFails(getDoc(doc(db, "estabelecimentos", estabelecimentoB.id)));
  });

  it("exige filtro de estabelecimento nas consultas de coleção", async () => {
    const db = usuarioA();
    await assertSucceeds(getDocs(query(
      collection(db, "produtos"),
      where("estabelecimentoId", "==", estabelecimentoA.id)
    )));
    await assertFails(getDocs(collection(db, "produtos")));
  });

  it("impede criar produto em nome de outro estabelecimento", async () => {
    const db = usuarioA();
    await assertFails(setDoc(doc(db, "produtos", "produto-invasor"), {
      estabelecimentoId: estabelecimentoB.id,
      nome: "Produto indevido",
      ativo: true
    }));
  });

  it("impede transferir um documento para outro estabelecimento", async () => {
    const db = usuarioA();
    await assertFails(updateDoc(doc(db, "produtos", "produto-a"), {
      estabelecimentoId: estabelecimentoB.id
    }));
  });
});

describe("livro imutável de movimentos do estoque", () => {
  function movimento(estabelecimentoId, produtoId) {
    return {
      estabelecimentoId,
      produtoId,
      produtoNome: "Produto",
      local: "geladeira",
      tipo: "entrada",
      quantidade: 4,
      delta: 4,
      origem: "teste-automatizado",
      registradoEm: Timestamp.now()
    };
  }

  it("permite registrar movimento válido de produto do próprio estabelecimento", async () => {
    const db = usuarioA();
    await assertSucceeds(setDoc(
      doc(db, "movimentosEstoque", "movimento-a"),
      movimento(estabelecimentoA.id, "produto-a")
    ));
  });

  it("impede vincular movimento a produto de outro estabelecimento", async () => {
    const db = usuarioA();
    await assertFails(setDoc(
      doc(db, "movimentosEstoque", "movimento-cruzado"),
      movimento(estabelecimentoA.id, "produto-b")
    ));
  });

  it("não permite alterar nem apagar movimentos já registrados", async () => {
    const db = usuarioA();
    const ref = doc(db, "movimentosEstoque", "movimento-imutavel");
    await assertSucceeds(setDoc(ref, movimento(estabelecimentoA.id, "produto-a")));
    await assertFails(updateDoc(ref, { delta: -4 }));
    await assertFails(deleteDoc(ref));
  });

  it("impede usuário de outro estabelecimento de ler o movimento", async () => {
    const dbA = usuarioA();
    const dbB = usuarioB();
    await assertSucceeds(setDoc(
      doc(dbA, "movimentosEstoque", "movimento-privado"),
      movimento(estabelecimentoA.id, "produto-a")
    ));
    await assertFails(getDoc(doc(dbB, "movimentosEstoque", "movimento-privado")));
  });
});

describe("controle de validade da prateleira e padaria", () => {
  it("permite registrar lote da padaria com data de produção e vencimento", async () => {
    const db = usuarioA();
    const agora = Timestamp.now();
    await assertSucceeds(setDoc(doc(db, "docesValidade", "lote-padaria-a"), {
      estabelecimentoId: estabelecimentoA.id,
      produtoId: "produto-a",
      nome: "Pão de mel",
      marca: "",
      categoria: "Padaria",
      variante: "",
      embalagem: "",
      volume: "",
      quantidade: 8,
      dataProducao: "2026-12-03",
      dataVencimento: "2026-12-08",
      tipoControle: "padaria",
      lote: "",
      observacao: "",
      ativo: true,
      criadoEm: agora,
      atualizadoEm: agora
    }));
  });

  it("impede registrar validade vinculada a produto de outro estabelecimento", async () => {
    const db = usuarioA();
    const agora = Timestamp.now();
    await assertFails(setDoc(doc(db, "docesValidade", "lote-padaria-invasor"), {
      estabelecimentoId: estabelecimentoA.id,
      produtoId: "produto-b",
      nome: "Produto indevido",
      quantidade: 1,
      dataProducao: "2026-12-03",
      dataVencimento: "2026-12-08",
      tipoControle: "padaria",
      ativo: true,
      criadoEm: agora,
      atualizadoEm: agora
    }));
  });
});


describe("histórico de ofertas da padaria", () => {
  function oferta(estabelecimentoId, overrides = {}) {
    const agora = Timestamp.now();
    return {
      estabelecimentoId,
      produtoNome: "Cuca",
      dataProducao: "2026-12-02",
      dataVencimento: "2026-12-03",
      quantidade: 12,
      criadoEm: agora,
      atualizadoEm: agora,
      ...overrides
    };
  }

  it("permite registrar oferta válida para o próprio estabelecimento", async () => {
    const db = usuarioA();
    await assertSucceeds(setDoc(doc(db, "ofertasPadaria", "oferta-a"), oferta(estabelecimentoA.id)));
  });

  it("impede registrar oferta em outro estabelecimento", async () => {
    const db = usuarioA();
    await assertFails(setDoc(doc(db, "ofertasPadaria", "oferta-invasora"), oferta(estabelecimentoB.id)));
  });

  it("impede quantidade inválida e produção posterior ao vencimento", async () => {
    const db = usuarioA();
    await assertFails(setDoc(doc(db, "ofertasPadaria", "oferta-quantidade"), oferta(estabelecimentoA.id, { quantidade: 0 })));
    await assertFails(setDoc(doc(db, "ofertasPadaria", "oferta-datas"), oferta(estabelecimentoA.id, {
      dataProducao: "2026-12-04",
      dataVencimento: "2026-12-03"
    })));
  });

  it("mantém o histórico sem permitir apagar registros", async () => {
    const db = usuarioA();
    const ref = doc(db, "ofertasPadaria", "oferta-imutavel");
    await assertSucceeds(setDoc(ref, oferta(estabelecimentoA.id)));
    await assertFails(deleteDoc(ref));
  });


  it("permite corrigir os dados de uma oferta sem mudar o estabelecimento", async () => {
    const db = usuarioA();
    const ref = doc(db, "ofertasPadaria", "oferta-correcao");
    await assertSucceeds(setDoc(ref, oferta(estabelecimentoA.id)));
    await assertSucceeds(updateDoc(ref, {
      quantidade: 9,
      atualizadoEm: Timestamp.now()
    }));
  });

  it("permite registrar um dia sem sobra quando a produção é informada", async () => {
    const db = usuarioA();
    await assertSucceeds(setDoc(
      doc(db, "ofertasPadaria", "oferta-sem-sobra"),
      oferta(estabelecimentoA.id, { quantidade: 0, quantidadeProduzida: 20 })
    ));
  });

  it("aceita quantidade produzida maior ou igual à colocada em oferta", async () => {
    const db = usuarioA();
    await assertSucceeds(setDoc(
      doc(db, "ofertasPadaria", "oferta-com-producao"),
      oferta(estabelecimentoA.id, { quantidade: 5, quantidadeProduzida: 5 })
    ));
  });

  it("impede quantidade produzida menor que a colocada em oferta", async () => {
    const db = usuarioA();
    await assertFails(setDoc(
      doc(db, "ofertasPadaria", "oferta-producao-menor"),
      oferta(estabelecimentoA.id, { quantidade: 12, quantidadeProduzida: 10 })
    ));
  });

  it("impede quantidade produzida inválida", async () => {
    const db = usuarioA();
    await assertFails(setDoc(
      doc(db, "ofertasPadaria", "oferta-producao-zero"),
      oferta(estabelecimentoA.id, { quantidade: 1, quantidadeProduzida: 0 })
    ));
    await assertFails(setDoc(
      doc(db, "ofertasPadaria", "oferta-producao-texto"),
      oferta(estabelecimentoA.id, { quantidadeProduzida: "20" })
    ));
  });

  it("permite acrescentar a produção a um registro antigo", async () => {
    const db = usuarioA();
    const ref = doc(db, "ofertasPadaria", "oferta-antiga");
    await assertSucceeds(setDoc(ref, oferta(estabelecimentoA.id)));
    await assertSucceeds(updateDoc(ref, {
      quantidadeProduzida: 20,
      atualizadoEm: Timestamp.now()
    }));
  });

  it("isola a leitura de ofertas por estabelecimento", async () => {
    const dbA = usuarioA();
    const dbB = usuarioB();
    await assertSucceeds(setDoc(doc(dbA, "ofertasPadaria", "oferta-privada"), oferta(estabelecimentoA.id)));
    await assertFails(getDoc(doc(dbB, "ofertasPadaria", "oferta-privada")));
  });
});

describe("pedidos de salgados e bolos", () => {
  function pedido(estabelecimentoId, overrides = {}) {
    const agora = Timestamp.now();
    return {
      estabelecimentoId,
      cliente: "Maria Souza",
      data: "2026-12-24",
      horario: "14:30",
      tipo: "retirada",
      categoria: "salgados",
      itens: "100 coxinhas",
      status: "pendente",
      criadoEm: agora,
      atualizadoEm: agora,
      ...overrides
    };
  }

  it("permite lançar pedido válido para o próprio estabelecimento", async () => {
    const db = usuarioA();
    await assertSucceeds(setDoc(doc(db, "pedidos", "pedido-a"), pedido(estabelecimentoA.id)));
    await assertSucceeds(setDoc(doc(db, "pedidos", "pedido-entrega"), pedido(estabelecimentoA.id, {
      tipo: "entrega", categoria: "ambos", endereco: "Rua A, 10", telefone: "(49) 99999-0000", observacoes: "sinal pago"
    })));
  });

  it("impede pedido em outro estabelecimento e dados inválidos", async () => {
    const db = usuarioA();
    await assertFails(setDoc(doc(db, "pedidos", "pedido-invasor"), pedido(estabelecimentoB.id)));
    await assertFails(setDoc(doc(db, "pedidos", "pedido-horario"), pedido(estabelecimentoA.id, { horario: "25:99" })));
    await assertFails(setDoc(doc(db, "pedidos", "pedido-tipo"), pedido(estabelecimentoA.id, { tipo: "correio" })));
    await assertFails(setDoc(doc(db, "pedidos", "pedido-cliente"), pedido(estabelecimentoA.id, { cliente: "" })));
    await assertFails(setDoc(doc(db, "pedidos", "pedido-extra"), pedido(estabelecimentoA.id, { campoExtra: 1 })));
  });

  it("permite editar e cancelar, mas nunca apagar", async () => {
    const db = usuarioA();
    const ref = doc(db, "pedidos", "pedido-edicao");
    await assertSucceeds(setDoc(ref, pedido(estabelecimentoA.id)));
    await assertSucceeds(updateDoc(ref, { horario: "16:00", itens: "120 coxinhas", atualizadoEm: Timestamp.now() }));
    await assertSucceeds(updateDoc(ref, { status: "cancelado", atualizadoEm: Timestamp.now() }));
    await assertFails(updateDoc(ref, { estabelecimentoId: estabelecimentoB.id }));
    await assertFails(deleteDoc(ref));
  });
});

describe("abas do menu desativadas", () => {
  it("permite o dono desativar abas conhecidas e bloqueia valores inválidos", async () => {
    const db = usuarioA();
    const ref = doc(db, "estabelecimentos", estabelecimentoA.id);
    await assertSucceeds(updateDoc(ref, { abasOcultas: ["perdas", "pedidos"] }));
    await assertSucceeds(updateDoc(ref, { abasOcultas: [] }));
    await assertFails(updateDoc(ref, { abasOcultas: ["aba-inventada"] }));
    await assertFails(updateDoc(ref, { abasOcultas: "perdas" }));
  });
});
