'use client';

// Registros: atas de reunião (decisões, pontos em aberto, próximos passos) e políticas (a versão nova sobrescreve a
// vigente e o histórico guarda o que mudou), como um wiki: a linha do tempo junta os dois. Regras em src/lib/registros.mjs; acesso no RLS (migration_registros.sql).
import { useState, useEffect, useMemo, useRef } from 'react';
import { registrosApi } from '@/lib/registrosDados';
import { montarAta, compararTextos, blocosDoTexto, partesNegrito, normalizarTexto, linhaDoTempo } from '@/lib/registros.mjs';
import { linkRegistro } from '@/lib/linkDireto.mjs';
import { hojeBrasil } from '@/lib/saldo.mjs';
import { IconeLapis, IconeMais, IconeLixeira, IconeCopiar } from '@/components/Icones';

const dataBr = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const momento = (d) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Recife', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const pendentes = (a) => (a.proximos_passos || []).filter(p => !p.feito).length;
const autoria = (quem, origem) => `${quem || 'sem autor'}${origem === 'teco' ? ', pelo Teco' : ''}`;

function Rico({ texto }) {
  const linha = (s) => partesNegrito(s).map((p, i) => (p.forte ? <strong key={i}>{p.texto}</strong> : p.texto));
  return (
    <div className="reg-texto">
      {blocosDoTexto(texto).map((b, i) => {
        if (b.tipo === 'titulo') return b.nivel === 1 ? <h3 key={i}>{linha(b.texto)}</h3> : <h4 key={i}>{linha(b.texto)}</h4>;
        if (b.tipo === 'lista') return <ul key={i}>{b.itens.map((x, k) => <li key={k}>{linha(x)}</li>)}</ul>;
        if (b.tipo === 'numerada') return <ol key={i} start={b.inicio}>{b.itens.map((x, k) => <li key={k}>{linha(x)}</li>)}</ol>;
        return <p key={i}>{b.linhas.map((x, k) => <span key={k}>{k > 0 && <br />}{linha(x)}</span>)}</p>;
      })}
    </div>
  );
}

const Bloco = ({ titulo, children }) => <section className="reg-bloco"><h3>{titulo}</h3>{children}</section>;

function VerAta({ ata, versoes, podeEditar, onPasso, onAbrir }) {
  const hoje = hojeBrasil();
  return (
    <>
      {ata.participantes.length > 0 && <p className="reg-meta">Participantes: {ata.participantes.join(', ')}</p>}
      {ata.resumo && <Rico texto={ata.resumo} />}
      {ata.decisoes.length > 0 && <Bloco titulo="Decisões"><ul>{ata.decisoes.map((x, i) => <li key={i}>{x}</li>)}</ul></Bloco>}
      {ata.pontos_abertos.length > 0 && <Bloco titulo="Pontos em aberto"><ul>{ata.pontos_abertos.map((x, i) => <li key={i}>{x}</li>)}</ul></Bloco>}
      {ata.proximos_passos.length > 0 && (
        <Bloco titulo="Próximos passos">
          <div className="reg-passos">
            {ata.proximos_passos.map((p, i) => (
              <label key={i} className={p.feito ? 'feito' : ''}>
                <input type="checkbox" checked={!!p.feito} disabled={!podeEditar} onChange={() => onPasso(i)} />
                <span className="reg-passo-txt">{p.texto}</span>
                <span className="reg-passo-info">{p.responsavel}{p.responsavel && p.prazo ? ' · ' : ''}{p.prazo && <span className={!p.feito && p.prazo < hoje ? 'reg-atrasado' : ''}>até {dataBr(p.prazo)}</span>}</span>
              </label>
            ))}
          </div>
        </Bloco>
      )}
      {ata.observacoes && <Bloco titulo="Observações"><Rico texto={ata.observacoes} /></Bloco>}
      {versoes.length > 0 && (
        <Bloco titulo="Políticas alteradas por esta reunião">
          <ul>{versoes.map(v => <li key={v.id}><button type="button" className="reg-link" onClick={() => onAbrir('politicas', v.politica_id)}>{v.titulo}, versão {v.versao}</button>: {v.alteracao}</li>)}</ul>
        </Bloco>
      )}
      <p className="reg-rodape">Registrada em {momento(ata.created_at)} por {autoria(ata.registrado_por, ata.origem)}.{ata.updated_at !== ata.created_at && ` Última alteração em ${momento(ata.updated_at)} por ${ata.atualizado_por || 'sem autor'}.`}</p>
    </>
  );
}

function Restrito({ valor, onChange }) {
  return <label className="reg-check"><input type="checkbox" checked={valor} onChange={e => onChange(e.target.checked)} /> Só administradores podem ver</label>;
}

function FormAta({ ata, admin, salvando, onSalvar, onCancelar }) {
  const [f, setF] = useState(() => ({
    titulo: ata?.titulo || '', data_reuniao: ata?.data_reuniao || hojeBrasil(), participantes: (ata?.participantes || []).join(', '),
    resumo: ata?.resumo || '', decisoes: (ata?.decisoes || []).join('\n'), pontos_abertos: (ata?.pontos_abertos || []).join('\n'),
    observacoes: ata?.observacoes || '', restrito: ata?.restrito || false,
  }));
  const [passos, setPassos] = useState(() => (ata?.proximos_passos?.length ? ata.proximos_passos : [{}]));
  const [erro, setErro] = useState('');
  const campo = (k) => ({ className: 'form-control', value: f[k], onChange: e => setF({ ...f, [k]: e.target.value }) });
  const passo = (i, k) => ({ className: 'form-control', value: passos[i][k] || '', onChange: e => setPassos(passos.map((p, x) => (x === i ? { ...p, [k]: e.target.value } : p))) });
  const enviar = (e) => {
    e.preventDefault();
    const { dados, erro: invalido } = montarAta({ ...f, proximos_passos: passos });
    if (invalido) { setErro(invalido.includes('vazia') ? 'Preencha pelo menos um campo além do título e da data.' : `Confira os campos: ${invalido}.`); return; }
    setErro('');
    onSalvar({ ...dados, restrito: f.restrito });
  };
  return (
    <form className="reg-form" onSubmit={enviar}>
      <div className="reg-form-linha">
        <label className="reg-cresce">Título da reunião<input {...campo('titulo')} required /></label>
        <label>Data<input type="date" {...campo('data_reuniao')} required /></label>
      </div>
      <label>Participantes (separados por vírgula)<input {...campo('participantes')} /></label>
      <label>Resumo<textarea rows={3} {...campo('resumo')} /></label>
      <label>Decisões (uma por linha)<textarea rows={4} {...campo('decisoes')} /></label>
      <label>Pontos em aberto (um por linha)<textarea rows={3} {...campo('pontos_abertos')} /></label>
      <fieldset>
        <legend>Próximos passos</legend>
        {passos.map((p, i) => (
          <div key={i} className="reg-passo-form">
            <input {...passo(i, 'texto')} placeholder="O que fazer" aria-label={`Passo ${i + 1}: o que fazer`} />
            <input {...passo(i, 'responsavel')} placeholder="Responsável" aria-label={`Passo ${i + 1}: responsável`} />
            <input type="date" {...passo(i, 'prazo')} aria-label={`Passo ${i + 1}: prazo`} />
            <button type="button" className="btn btn-secondary btn-sm" aria-label={`Remover passo ${i + 1}`} title="Remover" onClick={() => setPassos(passos.length > 1 ? passos.filter((_, x) => x !== i) : [{}])}><IconeLixeira /></button>
          </div>
        ))}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPassos([...passos, {}])}><IconeMais /> Passo</button>
      </fieldset>
      <label>Observações<textarea rows={3} {...campo('observacoes')} /></label>
      {admin && <Restrito valor={f.restrito} onChange={v => setF({ ...f, restrito: v })} />}
      {erro && <div className="dre-erro" role="alert">{erro}</div>}
      <div className="reg-form-acoes">
        <button type="button" className="btn btn-secondary" onClick={onCancelar}>Cancelar</button>
        <button type="submit" className="btn btn-primary" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar ata'}</button>
      </div>
    </form>
  );
}

function FormPolitica({ politica, atas, admin, salvando, onSalvar, onCancelar }) {
  const [f, setF] = useState(() => ({ titulo: politica?.titulo || '', conteudo: politica?.conteudo || '', vigente_desde: hojeBrasil(), alteracao: '', ata_id: '', restrito: politica?.restrito || false }));
  const campo = (k) => ({ className: 'form-control', value: f[k], onChange: e => setF({ ...f, [k]: e.target.value }) });
  const mudouTexto = !politica || f.titulo.trim() !== politica.titulo || f.conteudo.trim() !== politica.conteudo;
  const mudou = mudouTexto || f.restrito !== politica.restrito;
  const enviar = (e) => {
    e.preventDefault();
    if (!f.titulo.trim() || !f.conteudo.trim() || !mudou) return;
    // só trocar quem vê não cria versão
    if (!mudouTexto) { onSalvar({ restrito: f.restrito }); return; }
    onSalvar({ titulo: f.titulo.trim(), conteudo: f.conteudo.trim(), vigente_desde: f.vigente_desde, restrito: f.restrito, alteracao: f.alteracao.trim() || null, ata_id: f.ata_id || null });
  };
  return (
    <form className="reg-form" onSubmit={enviar}>
      <div className="reg-form-linha">
        <label className="reg-cresce">Título da política<input {...campo('titulo')} required /></label>
        <label>Vale a partir de<input type="date" {...campo('vigente_desde')} required /></label>
      </div>
      <label>Texto completo<textarea rows={18} {...campo('conteudo')} required /></label>
      <p className="ar-mudo">Para formatar: # no início da linha faz um título, - faz uma lista, **texto** deixa em negrito.</p>
      {politica && <label>O que mudou nesta versão<input {...campo('alteracao')} required={mudouTexto} placeholder="Ex.: prazo de reembolso passou de 10 para 15 dias" /></label>}
      {atas.length > 0 && (
        <label>Decidido na reunião (opcional)
          <select {...campo('ata_id')}><option value="">Nenhuma</option>{atas.map(a => <option key={a.id} value={a.id}>{dataBr(a.data_reuniao)} · {a.titulo}</option>)}</select>
        </label>
      )}
      {admin && <Restrito valor={f.restrito} onChange={v => setF({ ...f, restrito: v })} />}
      {politica && mudouTexto && <p className="reg-aviso">Ao salvar, esta passa a ser a versão {politica.versao + 1} e substitui a versão {politica.versao}, que fica no histórico.</p>}
      <div className="reg-form-acoes">
        <button type="button" className="btn btn-secondary" onClick={onCancelar}>Cancelar</button>
        <button type="submit" className="btn btn-primary" disabled={salvando || !mudou}>{salvando ? 'Salvando…' : politica ? (mudouTexto ? `Salvar versão ${politica.versao + 1}` : 'Salvar') : 'Salvar política'}</button>
      </div>
    </form>
  );
}

function Diferenca({ antes, depois }) {
  // mostra as linhas mudadas com uma linha de contexto em volta
  const d = compararTextos(antes, depois);
  const perto = (i) => [i - 1, i, i + 1].some(k => d[k] && d[k].tipo !== 'igual');
  return (
    <div className="reg-dif">
      {d.map((l, i) => (perto(i) && l.texto.trim() ? <div key={i} className={l.tipo}><span aria-hidden="true">{l.tipo === 'entrou' ? '+' : l.tipo === 'saiu' ? '−' : ''}</span><span className="sr-only">{l.tipo === 'entrou' ? 'Entrou: ' : l.tipo === 'saiu' ? 'Saiu: ' : ''}</span>{l.texto}</div> : null))}
      {d.every(l => l.tipo === 'igual' || !l.texto.trim()) && <p className="ar-mudo">O texto não mudou (só o título, a data ou espaços).</p>}
    </div>
  );
}

function Historico({ versoes, atas, onAbrir }) {
  const [aberta, setAberta] = useState(null); // { versao, modo: 'dif' | 'texto' }
  const abrir = (versao, modo) => setAberta(aberta?.versao === versao && aberta.modo === modo ? null : { versao, modo });
  return (
    <ol className="reg-hist">
      {versoes.map((v, i) => {
        const anterior = versoes[i + 1];
        const ata = atas.find(a => a.id === v.ata_id);
        const modo = aberta?.versao === v.versao ? aberta.modo : null;
        return (
          <li key={v.versao}>
            <div className="reg-hist-topo"><b>Versão {v.versao}</b>{i === 0 && <span className="badge badge-success">atual</span>}<span className="ar-mudo">vale a partir de {dataBr(v.vigente_desde)}</span></div>
            <p>{v.alteracao}</p>
            <p className="ar-mudo">Salva em {momento(v.created_at)} por {autoria(v.alterado_por, v.origem)}{ata && <>. Decidido em <button type="button" className="reg-link" onClick={() => onAbrir('atas', ata.id)}>{ata.titulo}, {dataBr(ata.data_reuniao)}</button></>}</p>
            <div className="reg-hist-acoes">
              {anterior && <button type="button" className="ar-link" aria-expanded={modo === 'dif'} onClick={() => abrir(v.versao, 'dif')}>{modo === 'dif' ? 'Fechar' : 'Ver o que mudou'}</button>}
              {i > 0 && <button type="button" className="ar-link" aria-expanded={modo === 'texto'} onClick={() => abrir(v.versao, 'texto')}>{modo === 'texto' ? 'Fechar' : 'Ver o texto desta versão'}</button>}
            </div>
            {modo === 'dif' && <Diferenca antes={anterior.conteudo} depois={v.conteudo} />}
            {modo === 'texto' && <div className="reg-antigo"><Rico texto={v.conteudo} /></div>}
          </li>
        );
      })}
    </ol>
  );
}

const NOMES_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
function LinhaDoTempo({ atas, versoes, busca, onAbrir }) {
  const meses = linhaDoTempo({ atas, versoes });
  if (!meses.length) return <p className="ar-mudo">{busca ? 'Nada encontrado.' : 'A história começa com a primeira ata ou política registrada.'}</p>;
  return (
    <div className="reg-linha">
      {meses.map(m => (
        <section key={m.mes}>
          <h2>{NOMES_MES[Number(m.mes.slice(5)) - 1]} de {m.mes.slice(0, 4)}</h2>
          <ol>
            {m.itens.map(it => {
              const { ata, versao: v } = it;
              const origem = v && atas.find(a => a.id === v.ata_id);
              return (
                <li key={(ata || v).id} className={it.tipo}>
                  <time dateTime={it.data}>{dataBr(it.data).slice(0, 5)}</time>
                  <div>
                    <span className="reg-tipo">{ata ? 'Reunião' : v.versao === 1 ? 'Política nova' : `Política, versão ${v.versao}`}</span>
                    <button type="button" className="reg-link forte" onClick={() => (ata ? onAbrir('atas', ata.id) : onAbrir('politicas', v.politica_id))}>{(ata || v).titulo}</button>
                    {ata && (ata.decisoes.length ? <ul>{ata.decisoes.slice(0, 4).map((d, i) => <li key={i}>{d}</li>)}{ata.decisoes.length > 4 && <li className="ar-mudo">e mais {ata.decisoes.length - 4}</li>}</ul> : ata.resumo && <p>{ata.resumo.length > 220 ? `${ata.resumo.slice(0, 220).trimEnd()}…` : ata.resumo}</p>)}
                    {ata && pendentes(ata) > 0 && <p className="ar-mudo">{pendentes(ata)} passo{pendentes(ata) > 1 ? 's' : ''} em aberto</p>}
                    {v && v.versao > 1 && <p>{v.alteracao}</p>}
                    {origem && <p className="ar-mudo">Decidido em <button type="button" className="reg-link" onClick={() => onAbrir('atas', origem.id)}>{origem.titulo}</button></p>}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

const textoAta = (r) => normalizarTexto([r.titulo, dataBr(r.data_reuniao), r.resumo, r.observacoes, ...r.participantes, ...r.decisoes, ...r.pontos_abertos, ...r.proximos_passos.flatMap(p => [p.texto, p.responsavel])].join(' '));

function CopiarLink({ tipo, id }) {
  const [estado, setEstado] = useState('');
  const copiar = async () => {
    const link = linkRegistro(window.location.origin, tipo, id);
    try { await navigator.clipboard.writeText(link); setEstado('Link copiado'); setTimeout(() => setEstado(''), 2500); } catch { window.prompt('Copie o link:', link); }
  };
  return <button type="button" className="btn btn-secondary btn-sm" onClick={copiar} title="Só abre para quem tem login no painel"><IconeCopiar /> <span aria-live="polite">{estado || 'Copiar link'}</span></button>;
}

const SEM_REGISTRO = {}; // referência fixa
export default function RegistrosModule({ permissao = 'ver_tudo', admin = false, api = registrosApi, inicial = SEM_REGISTRO }) {
  const podeEditar = admin || permissao === 'alterar';
  const [aba, setAba] = useState(inicial.aba || 'linha'); // 'linha' | 'atas' | 'politicas'
  const [dados, setDados] = useState(null); // { atas, politicas, versoes }
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [arquivadas, setArquivadas] = useState(false);
  const [sel, setSel] = useState({ atas: null, politicas: null, ...(inicial.id ? { [inicial.aba]: inicial.id } : {}) });
  const [editando, setEditando] = useState(null); // null | 'novo' | id
  const [salvando, setSalvando] = useState(false);
  const detalhe = useRef(null);

  useEffect(() => {
    let vivo = true;
    Promise.all([api.atas(), api.politicas(), api.versoes()])
      .then(([atas, politicas, versoes]) => {
        if (!vivo) return;
        setDados({ atas, politicas, versoes });
        if (!inicial.id) return; // aberto por link direto
        const r = { atas, politicas }[inicial.aba].find(x => x.id === inicial.id);
        if (!r) setErro('O registro deste link não existe mais ou é restrito aos administradores.');
        else if (r.arquivada) setArquivadas(true);
      })
      .catch(e => { if (vivo) setErro(e.message || String(e)); });
    return () => { vivo = false; };
  }, [api, inicial]);

  const lista = useMemo(() => {
    const t = normalizarTexto(busca);
    return (dados?.[aba] || []).filter(r => aba === 'atas' || arquivadas || !r.arquivada)
      .filter(r => !t || (aba === 'atas' ? textoAta(r) : normalizarTexto(`${r.titulo} ${r.conteudo}`)).includes(t));
  }, [dados, aba, busca, arquivadas]);
  const atual = lista.find(r => r.id === sel[aba]) || lista[0] || null;

  // Sair de um formulário aberto perde o que foi digitado: confirma antes
  const largar = () => !editando || window.confirm('Descartar o que você digitou?');
  const abrir = (id) => {
    if (!largar()) return;
    setEditando(null); setErro(''); setSel(s => ({ ...s, [aba]: id }));
    if (window.matchMedia?.('(max-width: 900px)').matches) setTimeout(() => detalhe.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };
  const trocarAba = (a) => { if (a === aba || !largar()) return; setEditando(null); setErro(''); setBusca(''); setAba(a); };

  // link entre registros: abre o item na aba dele
  const irPara = (a, id) => {
    if (a === 'politicas' && dados.politicas.find(p => p.id === id)?.arquivada) setArquivadas(true);
    setErro(''); setBusca(''); setAba(a); setSel(s => ({ ...s, [a]: id }));
  };

  const guardar = (r, versoes) => {
    setDados(d => {
      const l = [...d[aba].filter(x => x.id !== r.id), r];
      l.sort(aba === 'atas' ? (x, y) => y.data_reuniao.localeCompare(x.data_reuniao) || y.created_at.localeCompare(x.created_at) : (x, y) => x.titulo.localeCompare(y.titulo, 'pt-BR'));
      return { ...d, [aba]: l, ...(versoes ? { versoes } : {}) };
    });
    setSel(s => ({ ...s, [aba]: r.id }));
  };
  const gravar = async (campos, registro) => {
    setSalvando(true); setErro('');
    try {
      const r = await (aba === 'atas' ? api.salvarAta : api.salvarPolitica)(campos, registro);
      // a política já foi salva: se só o histórico não recarregar, avisa sem dizer que falhou
      const versoes = aba === 'politicas' ? await api.versoes().catch(() => null) : null;
      guardar(r, versoes);
      if (aba === 'politicas' && !versoes) setErro('A política foi salva, mas o histórico não recarregou. Atualize a página.');
      setEditando(null); if (!registro) setBusca('');
    } catch (e) { setErro(e.message || String(e)); } finally { setSalvando(false); }
  };
  const excluir = async (a) => {
    if (!window.confirm(`Excluir a ata "${a.titulo}" de ${dataBr(a.data_reuniao)}? Não dá para desfazer.`)) return;
    setErro('');
    try { await api.excluirAta(a.id); setDados(d => ({ ...d, atas: d.atas.filter(x => x.id !== a.id) })); } catch (e) { setErro(e.message || String(e)); }
  };

  const carregou = !!dados;
  const emEdicao = editando && editando !== 'novo' ? atual : null;
  const buscaT = normalizarTexto(busca);
  const temArquivadas = (dados?.politicas || []).some(p => p.arquivada);
  const Form = aba === 'atas' ? FormAta : FormPolitica;

  return (
    <div className="content-area active">
      <div className="reg-topo">
        <div className="dre-segmento" role="group" aria-label="Tipo de registro">
          {[['linha', 'Linha do tempo'], ['atas', 'Atas de reunião'], ['politicas', 'Políticas']].map(([v, r]) => <button key={v} type="button" className={aba === v ? 'ativo' : ''} aria-pressed={aba === v} onClick={() => trocarAba(v)}>{r}</button>)}
        </div>
        <input type="search" className="form-control reg-busca" placeholder={{ linha: 'Buscar na história', atas: 'Buscar nas atas', politicas: 'Buscar nas políticas' }[aba]} aria-label="Buscar" value={busca} disabled={!!editando} onChange={e => setBusca(e.target.value)} />
        {aba === 'politicas' && temArquivadas && <label className="reg-check"><input type="checkbox" checked={arquivadas} disabled={!!editando} onChange={e => setArquivadas(e.target.checked)} /> Mostrar arquivadas</label>}
        {podeEditar && carregou && aba !== 'linha' && <button type="button" className="btn btn-primary btn-sm reg-novo" onClick={() => { if (largar()) { setErro(''); setEditando('novo'); } }}><IconeMais /> {aba === 'atas' ? 'Nova ata' : 'Nova política'}</button>}
      </div>

      {erro && <div className="dre-erro" role="alert">{erro}</div>}
      {!carregou && !erro && <div className="dre-vazio">Carregando…</div>}

      {carregou && aba === 'linha' && (
        <LinhaDoTempo atas={dados.atas.filter(a => !buscaT || textoAta(a).includes(buscaT))} versoes={dados.versoes.filter(v => !buscaT || normalizarTexto(`${v.titulo} ${v.alteracao}`).includes(buscaT))} busca={busca} onAbrir={irPara} />
      )}
      {carregou && aba !== 'linha' && (
        <div className="reg-corpo">
          <nav className="reg-lista" aria-label={aba === 'atas' ? 'Atas' : 'Políticas'}>
            {!lista.length && <p className="ar-mudo reg-vazio">{busca ? 'Nada encontrado.' : aba === 'atas' ? 'Nenhuma ata registrada.' : 'Nenhuma política registrada.'}</p>}
            {lista.map(r => {
              const at = editando !== 'novo' && atual?.id === r.id;
              return (
                <button key={r.id} type="button" className={at ? 'ativo' : ''} aria-current={at ? 'true' : undefined} onClick={() => abrir(r.id)}>
                  <span className="reg-lista-data">{aba === 'atas' ? dataBr(r.data_reuniao) : `Versão ${r.versao} · a partir de ${dataBr(r.vigente_desde)}`}</span>
                  <b>{r.titulo}</b>
                  <span className="reg-lista-info">
                    {aba === 'atas' && pendentes(r) > 0 && <span>{pendentes(r)} passo{pendentes(r) > 1 ? 's' : ''} em aberto</span>}
                    {r.restrito && <span className="tag tag-neutral">Só administradores</span>}
                    {r.arquivada && <span className="tag tag-neutral">Arquivada</span>}
                  </span>
                </button>
              );
            })}
          </nav>

          <article className="reg-detalhe" ref={detalhe}>
            {editando ? (
              <>
                <h2>{emEdicao ? (aba === 'atas' ? 'Editar ata' : 'Atualizar política') : (aba === 'atas' ? 'Nova ata' : 'Nova política')}</h2>
                <Form key={`${aba}-${editando}`} ata={emEdicao} politica={emEdicao} atas={dados.atas} admin={admin} salvando={salvando} onSalvar={(c) => gravar(c, emEdicao)} onCancelar={() => { setErro(''); setEditando(null); }} />
              </>
            ) : atual ? (
              <>
                <header>
                  <div>
                    <h2>{atual.titulo}</h2>
                    <p className="reg-meta">{aba === 'atas' ? `Reunião de ${dataBr(atual.data_reuniao)}` : `Versão ${atual.versao}, vale a partir de ${dataBr(atual.vigente_desde)}`}{atual.restrito && ' · só administradores'}{atual.arquivada && ' · arquivada'}</p>
                  </div>
                  <div className="reg-acoes">
                    <CopiarLink key={atual.id} tipo={aba === 'atas' ? 'ata' : 'politica'} id={atual.id} />
                    {podeEditar && <>
                      {!atual.arquivada && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setErro(''); setEditando(atual.id); }}><IconeLapis /> {aba === 'atas' ? 'Editar' : 'Atualizar'}</button>}
                      {aba === 'politicas' && <button type="button" className="btn btn-secondary btn-sm" disabled={salvando} onClick={() => gravar({ arquivada: !atual.arquivada }, atual)}>{atual.arquivada ? 'Reativar' : 'Arquivar'}</button>}
                      {aba === 'atas' && admin && <button type="button" className="btn btn-secondary btn-sm" aria-label="Excluir ata" title="Excluir ata" onClick={() => excluir(atual)}><IconeLixeira /></button>}
                    </>}
                  </div>
                </header>
                {aba === 'atas'
                  ? <VerAta ata={atual} versoes={dados.versoes.filter(v => v.ata_id === atual.id)} onAbrir={irPara} podeEditar={podeEditar && !salvando} onPasso={(i) => gravar({ proximos_passos: atual.proximos_passos.map((p, x) => (x === i ? { ...p, feito: !p.feito } : p)) }, atual)} />
                  : <><Rico texto={atual.conteudo} /><Bloco titulo="Histórico de alterações"><Historico key={atual.id} versoes={dados.versoes.filter(v => v.politica_id === atual.id)} atas={dados.atas} onAbrir={irPara} /></Bloco></>}
              </>
            ) : <p className="ar-mudo">{podeEditar && !busca ? `Use "${aba === 'atas' ? 'Nova ata' : 'Nova política'}" para registrar a primeira, ou peça ao Teco.` : 'Nada para mostrar.'}</p>}
          </article>
        </div>
      )}
    </div>
  );
}
