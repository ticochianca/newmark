// Quem pode ver e gravar Registros pelo Teco: só pessoas da Newmark, conforme "Atas e políticas" na tela Usuários.
import { acessoTeco } from '@/lib/tecoAcesso';

// nome → { pessoa, admin } ou { negado: Response }. confirmado_por = vai gravar.
export const pessoaDosRegistros = (nome, campo, grupo = null) =>
  acessoTeco(nome, 'registros', { campo, minimo: campo === 'confirmado_por' ? 'alterar' : 'ver_tudo', grupo });
