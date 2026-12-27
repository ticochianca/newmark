// Fonte única das permissões: o que cada pessoa faz no painel e o que o Teco pode compartilhar com ela.
// Fica em profiles.permissoes (jsonb): { clientes: 'alterar', ..., teco: { clientes: 'ver_tudo', ... } }.
// Administrador sempre pode tudo. O que não estiver salvo usa o `padrao` daqui.
// O banco aplica as mesmas regras em migration_permissoes.sql (permissao_nivel) e migration_permissoes_financas.sql: mudou um padrão aqui, mude lá também
// (tests/permissoes.test.mjs confere).

export const NIVEIS = ['sem_acesso', 'ver_proprio', 'ver_tudo', 'alterar'];
const op = (rotulo, explica) => ({ rotulo, explica });

export const AREAS_PAINEL = [
  { key: 'dashboard', grupo: 'Geral', nome: 'Dashboard', inclui: 'Resumo do mês', padrao: 'ver_tudo',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Vê', 'Vê o resumo') } },
  { key: 'clientes', grupo: 'Clientes e contratos', nome: 'Clientes', inclui: 'Cadastro, e-mail de cobrança, proposta', padrao: 'alterar',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Só vê', 'Vê todos, sem mudar nada'), alterar: op('Altera', 'Cadastra, edita e exclui') } },
  { key: 'contratos', grupo: 'Clientes e contratos', nome: 'Contratos', inclui: 'Valor, reajuste, congelar, encerrar', padrao: 'alterar',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Só vê', 'Vê todos, sem mudar nada'), alterar: op('Altera', 'Cria, edita, congela e encerra') } },
  { key: 'alocacoes', grupo: 'Clientes e contratos', nome: 'Alocações', inclui: 'Quem atende cada contrato', padrao: 'alterar',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Só vê', 'Vê todas, sem mudar nada'), alterar: op('Altera', 'Muda quem atende e o percentual') } },
  { key: 'parcelas', grupo: 'Dinheiro que entra', nome: 'Parcelas', inclui: 'Cobranças, pagamentos, adiamentos', padrao: 'alterar',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Só vê', 'Vê todas, sem mudar nada'), alterar: op('Altera', 'Marca como paga, adia e muda valor') } },
  { key: 'emissoes', grupo: 'Dinheiro que entra', nome: 'Emissões', inclui: 'NF, boleto e e-mail de cobrança', padrao: 'sem_acesso',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), alterar: op('Altera', 'Emite, anexa e envia cobrança') } },
  { key: 'recebimentos', grupo: 'Dinheiro que entra', nome: 'Recebimentos', inclui: 'Análise do faturamento por cliente', padrao: 'ver_tudo',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Vê', 'Vê a análise completa') } },
  { key: 'extrato', grupo: 'Finanças da empresa', nome: 'Extrato', inclui: 'Tudo que entra e sai da conta, com saldo', padrao: 'sem_acesso',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Só vê', 'Vê todas as movimentações e o saldo'), alterar: op('Altera', 'Concilia, categoriza e cadastra contas') } },
  { key: 'contas_pagar', grupo: 'Finanças da empresa', nome: 'Contas a pagar', inclui: 'Inclui salários, pró-labore e distribuição', padrao: 'sem_acesso',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Só vê', 'Vê todas as contas e recorrentes'), alterar: op('Altera', 'Cadastra, edita, paga e cancela') } },
  { key: 'dre', grupo: 'Finanças da empresa', nome: 'DRE', inclui: 'Inclui valores por pessoa, saldo e investimentos', padrao: 'sem_acesso',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Vê', 'Vê o resultado e cada lançamento') } },
  { key: 'fluxo', grupo: 'Finanças da empresa', nome: 'Fluxo de caixa', inclui: 'Previsão do saldo, com cada pagamento', padrao: 'sem_acesso',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Vê', 'Vê a previsão e cada lançamento') } },
  { key: 'investimentos', grupo: 'Finanças da empresa', nome: 'Investimentos', inclui: 'Saldo aplicado e rendimento', padrao: 'sem_acesso',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Só vê', 'Vê a posição e os movimentos'), alterar: op('Altera', 'Muda taxa e saldo informado') } },
  { key: 'agenda', grupo: 'Equipe', nome: 'Agenda', inclui: 'Compromissos com clientes', padrao: 'alterar',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_proprio: op('Só a própria', 'Vê e edita só a própria agenda'), ver_tudo: op('Vê todas', 'Vê a de todos e edita só a própria'), alterar: op('Altera todas', 'Vê e edita a agenda de todos') } },
  { key: 'reembolsos', grupo: 'Equipe', nome: 'Reembolsos', inclui: 'Pedidos e comissões de captação', padrao: 'ver_proprio',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_proprio: op('Só os próprios', 'Pede e acompanha só os próprios'), ver_tudo: op('Vê todos', 'Vê os de todos e pede os próprios'), alterar: op('Avalia e paga', 'Edita, devolve e marca como pago') } },
  { key: 'registros', grupo: 'Equipe', nome: 'Registros', inclui: 'Atas de reunião e políticas', padrao: 'ver_tudo',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Só vê', 'Lê o que não é restrito'), alterar: op('Altera', 'Cria e edita atas e políticas') } },
  { key: 'site', grupo: 'Site', nome: 'Site', inclui: 'Artigos, cases, logos e contatos', padrao: 'ver_tudo',
    opcoes: { sem_acesso: op('Sem acesso', 'A tela não aparece no menu'), ver_tudo: op('Só vê', 'Vê o conteúdo e os contatos'), alterar: op('Altera', 'Publica, edita e exclui') } },
];

export const AREAS_TECO = [
  { key: 'clientes', nome: 'Clientes e contratos', inclui: 'Contato, serviço, valor, reajuste, quem atende', padrao: 'ver_tudo',
    opcoes: { sem_acesso: op('Não conta', 'O Teco não responde sobre isso'), ver_tudo: op('Conta', 'O Teco responde') } },
  { key: 'cobrancas', nome: 'Cobranças e recebimentos', inclui: 'Vencidas, quanto entrou, NF e boleto', padrao: 'ver_tudo',
    opcoes: { sem_acesso: op('Não conta', 'O Teco não responde sobre isso'), ver_tudo: op('Conta', 'O Teco responde') } },
  { key: 'alocacao', nome: 'Valor alocado por pessoa', inclui: 'Quanto cada um tem no mês', padrao: 'ver_tudo',
    opcoes: { sem_acesso: op('Não conta', 'O Teco não responde sobre isso'), ver_proprio: op('Só o próprio', 'Só o valor da própria pessoa'), ver_tudo: op('Conta de todos', 'O valor de toda a equipe') } },
  { key: 'pendencias', nome: 'Pendências', inclui: 'Tarefas abertas no painel', padrao: 'ver_tudo',
    opcoes: { sem_acesso: op('Não conta', 'O Teco não responde sobre isso'), ver_tudo: op('Conta', 'O Teco responde') } },
  { key: 'reembolsos', nome: 'Reembolsos', inclui: 'Pedidos e comissões de captação', padrao: 'ver_proprio',
    opcoes: { sem_acesso: op('Não conta', 'Não consulta nem lança'), ver_proprio: op('Só os próprios', 'Consulta e lança só os próprios'), ver_tudo: op('Conta de todos', 'Consulta os de todos e lança os próprios') } },
  { key: 'registros', nome: 'Atas e políticas', inclui: 'O que foi decidido e o que vale', padrao: 'alterar',
    opcoes: { sem_acesso: op('Não conta', 'O Teco não responde sobre isso'), ver_tudo: op('Conta', 'Consulta, sem registrar'), alterar: op('Conta e registra', 'Consulta e registra atas') } },
];

// Grupo do WhatsApp: todos leem, então só vai o que TODA a equipe ativa pode receber por inteiro. "Só o próprio" não serve em grupo.
export const liberadoNoGrupo = (perfis, key) => {
  const ativos = perfis.filter(p => p.ativo !== false);
  return ativos.length > 0 && ativos.every(p => atende(nivelTeco(p, key), 'ver_tudo'));
};

// Só administrador, sem opção de liberar (o banco também recusa)
export const SO_ADMIN_PAINEL = ['Usuários e permissões', 'Edição do plano de contas'];
export const SO_ADMIN_TECO = ['Saldo da conta', 'DRE', 'Contas recorrentes', 'Contas a pagar', 'Registros restritos'];
export const ABAS_ADMIN = ['usuarios'];

export const ehAdmin = (perfil) => perfil?.perfil === 'Administrador';

// Valor salvo → nível que a área oferece. Um nível que não existe mais cai para o mais próximo abaixo, nunca para cima.
export function ajustarNivel(area, salvo) {
  if (salvo === undefined || salvo === null) return area.padrao;
  for (let i = NIVEIS.indexOf(salvo); i > 0; i--) if (area.opcoes[NIVEIS[i]]) return NIVEIS[i];
  return 'sem_acesso';
}

const nivel = (areas, salvos, perfil, key) => {
  const area = areas.find(a => a.key === key);
  if (!area || !perfil || perfil.ativo === false) return 'sem_acesso';
  return ehAdmin(perfil) ? 'alterar' : ajustarNivel(area, salvos?.[key]);
};
export const nivelPainel = (perfil, key) => nivel(AREAS_PAINEL, perfil?.permissoes, perfil, key);
export const nivelTeco = (perfil, key) => nivel(AREAS_TECO, perfil?.permissoes?.teco, perfil, key);
export const atende = (tem, minimo) => NIVEIS.indexOf(tem) >= NIVEIS.indexOf(minimo);

// Junta as mudanças da tela ao que está salvo, sem apagar o resto. mudancas: { painel: {area: nivel}, teco: {area: nivel} }
export function juntarPermissoes(salvas, { painel = {}, teco = {} }) {
  const base = salvas || {};
  return { ...base, ...painel, teco: { ...(base.teco || {}), ...teco } };
}
