"use client";

// Usuários: quem entra no painel, o que cada pessoa pode fazer nele e o que o Teco pode contar para ela.
// Áreas, níveis e padrões vêm de src/lib/permissoes.mjs, os mesmos usados pelo servidor, pelo Teco e pelo banco.
import { Fragment, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/apiFetch';
import { IconeLapis } from '@/components/Icones';
import { AREAS_PAINEL, AREAS_TECO, SO_ADMIN_PAINEL, SO_ADMIN_TECO, ehAdmin, nivelPainel, nivelTeco, juntarPermissoes } from '@/lib/permissoes.mjs';

const PARTES = [
  { key: 'painel', titulo: 'No painel', sub: 'O que a pessoa vê e muda quando entra com o login dela', areas: AREAS_PAINEL, nivel: nivelPainel, soAdmin: SO_ADMIN_PAINEL },
  { key: 'teco', titulo: 'Pelo Teco', sub: 'No grupo, ele só conta o que está liberado para toda a equipe', areas: AREAS_TECO, nivel: nivelTeco, soAdmin: SO_ADMIN_TECO },
];
const primeiroNome = (nome) => (nome || '').split(' ')[0];

const bancoReal = {
  async listar() {
    const [{ data, error }, { data: sessao }] = await Promise.all([
      supabase.from('profiles').select('id, nome, perfil, ativo, permissoes, created_at').order('created_at', { ascending: true }),
      supabase.auth.getUser(),
    ]);
    if (error) throw new Error(error.message);
    return { usuarios: data, meuId: sessao?.user?.id };
  },
  // Junta com o que está salvo agora, para não desfazer algo mudado em outra janela
  async salvarPermissoes(id, mudancas) {
    const { data: atual, error: e1 } = await supabase.from('profiles').select('permissoes').eq('id', id).single();
    if (e1) throw new Error(e1.message);
    return this.salvarCadastro(id, { permissoes: juntarPermissoes(atual.permissoes, mudancas) });
  },
  async salvarCadastro(id, dados) {
    const { data, error } = await supabase.from('profiles').update(dados).eq('id', id).select('id');
    if (error) throw new Error(error.message);
    if (!data.length) throw new Error('só um administrador pode mudar isso');
  },
  async criar(dados) {
    const res = await apiFetch('/api/usuarios', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados) });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
  },
};

export default function UsuariosModule({ banco = bancoReal }) {
  const [usuarios, setUsuarios] = useState([]);
  const [meuId, setMeuId] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [foco, setFoco] = useState('');            // '' = toda a equipe; id = uma pessoa
  const [mudancas, setMudancas] = useState({});    // { [id]: { painel: { area: nivel }, teco: { area: nivel } } }
  const [salvando, setSalvando] = useState(false);
  const [cadastro, setCadastro] = useState(null);  // modal: { id?, nome, email, senha, perfil, ativo }
  const [cadastroSalvando, setCadastroSalvando] = useState(false);
  const [cadastroErro, setCadastroErro] = useState('');

  const carregar = async () => {
    try {
      const r = await banco.listar();
      setUsuarios(r.usuarios);
      setMeuId(r.meuId);
      setErro('');
    } catch (e) {
      setErro('Não foi possível carregar os usuários: ' + e.message);
    }
    setCarregando(false);
  };
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { carregar(); }, []);

  const ativos = usuarios.filter(u => u.ativo !== false).sort((a, b) => ehAdmin(b) - ehAdmin(a));
  const bloqueados = usuarios.filter(u => u.ativo === false);
  const pessoa = ativos.find(u => u.id === foco);

  const salvo = (parte, u, area) => parte.nivel(u, area.key);
  const atual = (parte, u, area) => mudancas[u.id]?.[parte.key]?.[area.key] ?? salvo(parte, u, area);
  const mudou = (parte, u, area) => atual(parte, u, area) !== salvo(parte, u, area);

  const mudar = (parte, u, area, nivel) => {
    setAviso('');
    setMudancas(prev => {
      const daParte = { ...(prev[u.id]?.[parte.key] || {}) };
      if (nivel === salvo(parte, u, area)) delete daParte[area.key]; else daParte[area.key] = nivel;
      return { ...prev, [u.id]: { ...prev[u.id], [parte.key]: daParte } };
    });
  };
  const copiarDe = (origem, destino) => PARTES.forEach(parte => parte.areas.forEach(area => mudar(parte, destino, area, atual(parte, origem, area))));

  const lista = ativos.flatMap(u => PARTES.flatMap(parte => parte.areas.filter(a => mudou(parte, u, a)).map(area => ({ u, parte, area }))));

  const salvar = async () => {
    setSalvando(true);
    setErro('');
    const nomes = [];
    try {
      for (const u of ativos.filter(x => lista.some(l => l.u.id === x.id))) {
        await banco.salvarPermissoes(u.id, mudancas[u.id]);
        nomes.push(primeiroNome(u.nome));
        setMudancas(prev => ({ ...prev, [u.id]: undefined }));
      }
      setAviso(`Permissões de ${nomes.join(', ')} salvas. No painel, valem quando a pessoa recarregar a página; no Teco, já na próxima pergunta.`);
    } catch (e) {
      setErro(`${nomes.length ? `Salvei ${nomes.join(', ')}, mas parei em seguida. ` : ''}Não foi possível salvar: ${e.message}`);
    }
    await carregar();
    setSalvando(false);
  };

  const salvarCadastro = async (e) => {
    e.preventDefault();
    const { id, nome, email, senha, perfil, ativo } = cadastro;
    const antes = usuarios.find(u => u.id === id);
    if (perfil === 'Administrador' && !ehAdmin(antes) && !confirm(`${nome} vai ver e mudar tudo, inclusive DRE, extrato, saldo e contas a pagar. Confirma?`)) return;
    setCadastroSalvando(true);
    setCadastroErro('');
    try {
      if (id) await banco.salvarCadastro(id, id === meuId ? { nome } : { nome, perfil, ativo });
      else await banco.criar({ nome, email, senha, perfil });
      setCadastro(null);
      await carregar();
    } catch (err) {
      setCadastroErro(err.message);
    }
    setCadastroSalvando(false);
  };

  const editar = (u) => { setCadastroErro(''); setCadastro({ id: u.id, nome: u.nome, perfil: u.perfil, ativo: u.ativo !== false }); };
  const campo = (nome) => ({ value: cadastro[nome], onChange: e => setCadastro({ ...cadastro, [nome]: e.target.value }) });

  return (
    <section className="content-area active">
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Ver permissões de">
          <button type="button" aria-pressed={!pessoa} onClick={() => setFoco('')}>Toda a equipe</button>
          {ativos.filter(u => !ehAdmin(u)).map(u => (
            <button type="button" key={u.id} aria-pressed={foco === u.id} onClick={() => setFoco(u.id)}>{primeiroNome(u.nome)}</button>
          ))}
        </div>
        <span className="spacer" />
        <button className="btn btn-primary" onClick={() => { setCadastroErro(''); setCadastro({ nome: '', email: '', senha: '', perfil: 'Colaborador' }); }}>Novo usuário</button>
      </div>

      <div className="perm-legenda" aria-hidden="true">
        {[['alterar', 'Altera'], ['ver_tudo', 'Vê tudo'], ['ver_proprio', 'Só o que é da pessoa'], ['sem_acesso', 'Sem acesso']].map(([n, t]) => <span key={n}><i className={`perm-cor perm-${n}`} />{t}</span>)}
      </div>

      {erro && <div className="dre-erro" role="alert">{erro}</div>}
      {aviso && <div className="perm-aviso" role="status">{aviso}</div>}

      {carregando ? <div className="dre-vazio">Carregando…</div> : pessoa ? (
        <PorPessoa pessoa={pessoa} outros={ativos.filter(u => !ehAdmin(u) && u.id !== pessoa.id)} atual={atual} mudou={mudou} mudar={mudar} copiarDe={copiarDe} editar={editar} />
      ) : (
        <div className="table-container perm-quadro">
          <table className="perm-tabela">
            <thead>
              <tr>
                <th scope="col" className="perm-area">Área</th>
                {ativos.map(u => (
                  <th scope="col" key={u.id}>
                    <div className="perm-pessoa">
                      <span className="avatar">{u.nome?.charAt(0).toUpperCase()}</span>
                      <span><strong>{primeiroNome(u.nome)}</strong><small>{ehAdmin(u) ? 'Administrador' : 'Colaborador'}</small></span>
                      <button type="button" className="icon-btn" aria-label={`Editar cadastro de ${u.nome}`} title="Nome, perfil e bloqueio" onClick={() => editar(u)}><IconeLapis /></button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            {PARTES.map(parte => (
              <tbody key={parte.key}>
                <tr className="perm-parte"><th scope="rowgroup" colSpan={ativos.length + 1}><span>{parte.titulo}<small>{parte.sub}</small></span></th></tr>
                {parte.areas.map((area, i) => (
                  <Fragment key={area.key}>
                    {area.grupo && area.grupo !== parte.areas[i - 1]?.grupo && <tr className="perm-grupo"><th scope="rowgroup" colSpan={ativos.length + 1}><span>{area.grupo}</span></th></tr>}
                    <tr>
                      <th scope="row" className="perm-area">{area.nome}<small>{area.inclui}</small></th>
                      {ativos.map(u => {
                        const nivel = atual(parte, u, area);
                        if (ehAdmin(u)) return <td key={u.id}><span className="perm-fixo">Tudo</span></td>;
                        return (
                          <td key={u.id}>
                            <select
                              className={`perm-select perm-${nivel}${mudou(parte, u, area) ? ' perm-mudou' : ''}`}
                              aria-label={`${parte.titulo}, ${area.nome}, ${u.nome}`} title={area.opcoes[nivel].explica}
                              value={nivel} onChange={e => mudar(parte, u, area, e.target.value)}
                            >
                              {Object.entries(area.opcoes).map(([n, o]) => <option key={n} value={n}>{o.rotulo}</option>)}
                            </select>
                          </td>
                        );
                      })}
                    </tr>
                  </Fragment>
                ))}
                <tr className="perm-trava">
                  <th scope="row" className="perm-area">Só administrador<small>{parte.soAdmin.join(', ')}</small></th>
                  {ativos.map(u => <td key={u.id}>{ehAdmin(u) ? <span className="perm-fixo">Tudo</span> : <span className="perm-fechado">Fechado</span>}</td>)}
                </tr>
              </tbody>
            ))}
          </table>
        </div>
      )}

      {bloqueados.length > 0 && !pessoa && (
        <div className="perm-bloqueados">
          <strong>Bloqueados</strong> (não entram no painel e o Teco não responde):
          {bloqueados.map(u => <button type="button" key={u.id} className="btn btn-secondary" onClick={() => editar(u)}>{u.nome}</button>)}
        </div>
      )}

      {lista.length > 0 && (
        <div className="perm-barra" role="region" aria-label="Mudanças a salvar">
          <div>
            <strong>{lista.length === 1 ? '1 mudança a salvar' : `${lista.length} mudanças a salvar`}</strong>
            <ul>
              {lista.map(({ u, parte, area }) => (
                <li key={u.id + parte.key + area.key}>
                  {primeiroNome(u.nome)}, {parte.key === 'teco' ? 'Teco: ' : ''}{area.nome}: {area.opcoes[salvo(parte, u, area)].rotulo} → <b>{area.opcoes[atual(parte, u, area)].rotulo}</b>
                </li>
              ))}
            </ul>
          </div>
          <button className="btn btn-secondary" disabled={salvando} onClick={() => setMudancas({})}>Descartar</button>
          <button className="btn btn-primary" disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar'}</button>
        </div>
      )}

      {cadastro && (
        <div className="modal-overlay active">
          <div className="modal" style={{ maxWidth: '450px' }} role="dialog" aria-modal="true" aria-label={cadastro.id ? 'Editar usuário' : 'Novo usuário'}>
            <div className="modal-header">
              <h2>{cadastro.id ? 'Editar usuário' : 'Novo usuário'}</h2>
              <button className="close-modal" aria-label="Fechar" onClick={() => setCadastro(null)}>&times;</button>
            </div>
            <div className="modal-body">
              <form id="form-usuario" onSubmit={salvarCadastro}>
                <div className="form-group"><label htmlFor="u-nome">Nome completo</label><input id="u-nome" className="form-control" required {...campo('nome')} /></div>
                {!cadastro.id && <>
                  <div className="form-group"><label htmlFor="u-email">E-mail</label><input id="u-email" type="email" className="form-control" required {...campo('email')} /></div>
                  <div className="form-group"><label htmlFor="u-senha">Senha inicial</label><input id="u-senha" type="password" autoComplete="new-password" className="form-control" required minLength={6} {...campo('senha')} /></div>
                </>}
                <div className="form-group">
                  <label htmlFor="u-perfil">Perfil</label>
                  <select id="u-perfil" className="form-control" disabled={cadastro.id === meuId} {...campo('perfil')}>
                    <option value="Colaborador">Colaborador (você escolhe o que pode)</option>
                    <option value="Administrador">Administrador (pode tudo)</option>
                  </select>
                </div>
                {cadastro.id && (
                  <div className="form-group">
                    <label htmlFor="u-ativo">Acesso</label>
                    <select id="u-ativo" className="form-control" disabled={cadastro.id === meuId} value={cadastro.ativo ? 'sim' : 'nao'} onChange={e => setCadastro({ ...cadastro, ativo: e.target.value === 'sim' })}>
                      <option value="sim">Ativo</option>
                      <option value="nao">Bloqueado (não entra no painel nem usa o Teco)</option>
                    </select>
                  </div>
                )}
                {cadastro.id === meuId && <p className="sub-text">Você não pode bloquear nem mudar o perfil do seu próprio usuário.</p>}
              </form>
              {cadastroErro && <div className="dre-erro" role="alert">{cadastroErro}</div>}
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" type="button" disabled={cadastroSalvando} onClick={() => setCadastro(null)}>Cancelar</button>
              <button type="submit" form="form-usuario" className="btn btn-primary" disabled={cadastroSalvando}>{cadastroSalvando ? 'Salvando…' : cadastro.id ? 'Salvar' : 'Criar usuário'}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// Uma pessoa só: todas as opções à vista, com o que cada uma significa
function PorPessoa({ pessoa, outros, atual, mudou, mudar, copiarDe, editar }) {
  return (
    <>
      <div className="perm-cabeca">
        <span className="avatar">{pessoa.nome?.charAt(0).toUpperCase()}</span>
        <h2>{pessoa.nome}</h2>
        <button type="button" className="btn btn-secondary" onClick={() => editar(pessoa)}>Editar cadastro</button>
        {outros.length > 0 && (
          <select className="form-control" aria-label={`Deixar ${pessoa.nome} igual a outra pessoa`} value="" onChange={e => copiarDe(outros.find(o => o.id === e.target.value), pessoa)}>
            <option value="" disabled>Deixar igual a…</option>
            {outros.map(o => <option key={o.id} value={o.id}>{o.nome}</option>)}
          </select>
        )}
      </div>
      <div className="perm-duas">
        {PARTES.map(parte => (
          <div className="perm-cartao" key={parte.key}>
            <h3>{parte.titulo}<small>{parte.sub}</small></h3>
            {parte.areas.map(area => {
              const nivel = atual(parte, pessoa, area);
              return (
                <div className={`perm-linha${mudou(parte, pessoa, area) ? ' perm-linha-mudou' : ''}`} key={area.key}>
                  <div className="perm-linha-nome">{area.nome}<small>{area.opcoes[nivel].explica}</small></div>
                  <div className="perm-opcoes" role="group" aria-label={`${parte.titulo}, ${area.nome}`}>
                    {Object.entries(area.opcoes).map(([n, o]) => (
                      <button type="button" key={n} title={o.explica} aria-pressed={n === nivel} className={n === nivel ? `perm-${n}` : ''} onClick={() => mudar(parte, pessoa, area, n)}>{o.rotulo}</button>
                    ))}
                  </div>
                </div>
              );
            })}
            <div className="perm-linha perm-linha-trava"><div className="perm-linha-nome">Só administrador<small>{parte.soAdmin.join(', ')}</small></div><span className="perm-fechado">Fechado</span></div>
          </div>
        ))}
      </div>
    </>
  );
}
