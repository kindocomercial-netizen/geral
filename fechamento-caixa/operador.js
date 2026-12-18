(function () {
  // Fechamento às cegas: o operador lança só a gaveta e os relatórios das maquininhas
  // (laranjinha e C6). Não vê o relatório do Anglo nem diferença; quem confere é o gerente.
  const { DENOMINACOES, paraCentavos, formatar, totalContagem } = window.Calc;
  const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const CONF = { alta: 'provável', media: 'possível', baixa: 'verifique' };
  const CAMPOS = ['trocoInicial', 'suprimento', 'credito', 'creditoParcelado', 'debito', 'pixLaranjinha', 'pixC6', 'trocoFinal', 'despesas', 'valeTransporte'];
  const LOCAL = 'fechamento-operador:';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hoje = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const dataBR = (iso) => iso.split('-').reverse().join('/');
  const dataObj = (iso) => new Date(iso + 'T12:00:00');
  const paraCampo = (c) => (c ? formatar(c, false).replace('−', '-') : '');
  const sinal = (v) => (v > 0 ? '+' : '') + formatar(v, false);
  const hora = (iso) => { try { return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
  const lerLocal = (k, p) => { try { const v = localStorage.getItem(LOCAL + k); return v == null ? p : JSON.parse(v); } catch { return p; } };
  const gravarLocal = (k, v) => { try { localStorage.setItem(LOCAL + k, JSON.stringify(v)); } catch {} };
  const apagarLocal = (k) => { try { localStorage.removeItem(LOCAL + k); } catch {} };

  function avisar(msg) {
    const el = $('#aviso');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(avisar.t);
    avisar.t = setTimeout(() => (el.hidden = true), 3200);
  }

  // ---------- dados: banco compartilhado do artifact ou, fora dele, este navegador ----------
  let registros = [];          // fechamentos enviados, mais recentes primeiro
  let resultados = {};         // id -> diferenças apuradas pelo gerente (só depois do envio)
  let perfil = window.PERFIL_INICIAL || null;
  let loja = { qtdCaixas: 3, tolerancia: 200 };
  let banco = null;
  let podeEscrever = true;

  async function conectar() {
    const db = window.claude?.use ? await window.claude.use('db').catch(() => null) : null;
    if (!db) {
      registros = lerLocal('registros', []);
      $('#conexao').textContent = 'NÃO CONECTADO À LOJA: o que você enviar fica só neste computador. Entre na conta Claude da loja e recarregue a página.';
      $('#conexao').classList.add('offline');
      if (registros.length) {
        mostrarAcao(`Baixar ${registros.length} ${registros.length === 1 ? 'fechamento guardado' : 'fechamentos guardados'} neste computador`, () => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([JSON.stringify({ tipo: 'fechamentos-pendentes', registros }, null, 1)], { type: 'application/json' }));
          a.download = `fechamentos-pendentes-${hoje()}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        });
      }
      render();
      return;
    }
    banco = {
      salvar: (id, corpo) => db.collection('fechamentos').doc(id).set(corpo),
    };
    $('#conexao').textContent = 'Envios compartilhados com a loja';
    let pendentesVerificados = false;
    db.collection('resultados').orderBy('data', 'desc').limit(200).onSnapshot((snap) => {
      resultados = Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
      render();
    }, () => {});
    db.collection('fechamentos').orderBy('data', 'desc').limit(600).onSnapshot((snap) => {
      registros = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      render();
      if (!pendentesVerificados) { pendentesVerificados = true; enviarPendentes(); }
      if (podeEscrever) mostrarAcao('Enviar arquivo de fechamentos guardados no caixa', importarArquivo);
    }, () => {
      $('#conexao').textContent = 'Sem conexão com os envios. Recarregue a página.';
      $('#conexao').classList.add('offline');
    });
    try {
      const [p, l] = await Promise.all([db.doc('config/perfil').get(), db.doc('config/loja').get()]);
      if (p.exists) perfil = p.data();
      if (l.exists) loja = { ...loja, ...l.data() };
      renderCaixas();
      atualizar();
    } catch {}
    try {
      const user = await window.claude.use('user');
      const pode = user && (await user.can('data.write'));
      if (pode === false) {
        podeEscrever = false;
        $('#conexao').textContent = 'Você pode ver os envios, mas não enviar. Peça acesso de Colaborador.';
        atualizar();
      }
    } catch {}
  }

  // Envios feitos em modo local (sem conexão) ficam neste navegador; quando a
  // página volta a conectar, sobem para a loja os que ainda não existem lá.
  async function enviarPendentes() {
    const locais = lerLocal('registros', []);
    if (!locais.length || !banco) return;
    const faltam = locais.filter((l) => !registros.some((r) => r.id === l.id));
    let ok = 0;
    for (const { id, ...corpo } of faltam) {
      try { await banco.salvar(id, { ...corpo, enviadoOffline: true }); ok++; } catch { return; }
    }
    apagarLocal('registros');
    if (ok) avisar(`${ok} ${ok === 1 ? 'fechamento salvo' : 'fechamentos salvos'} só neste computador ${ok === 1 ? 'foi enviado' : 'foram enviados'} agora para a loja.`);
  }

  function mostrarAcao(texto, acao) {
    const el = $('#conexao-acoes');
    el.innerHTML = `<button type="button" class="link-acao">${esc(texto)}</button>`;
    el.firstChild.onclick = acao;
    el.hidden = false;
  }

  // Recebe o arquivo baixado num caixa que estava sem conexão e sobe o que falta.
  function importarArquivo() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = async () => {
      try {
        const dados = JSON.parse(await inp.files[0].text());
        const lista = (dados.registros || []).filter((r) => r && /^\d{4}-\d{2}-\d{2}_cx\d+$/.test(r.id) && r.data && r.caixa);
        const novos = lista.filter((l) => !registros.some((r) => r.id === l.id));
        for (const { id, ...corpo } of novos) await banco.salvar(id, { ...corpo, enviadoOffline: true });
        avisar(`${novos.length} de ${lista.length} ${lista.length === 1 ? 'fechamento enviado' : 'fechamentos enviados'}` + (lista.length > novos.length ? ' (os outros já estavam na loja).' : '.'));
      } catch { avisar('Não consegui ler esse arquivo. Use o arquivo baixado pela própria página do caixa.'); }
    };
    inp.click();
  }

  // ---------- estado do formulário ----------
  let caixa = null;
  let c = vazio();
  let existente = null;
  // Depois de enviado, o caixa daquele dia fica travado; só o gerente libera uma correção.
  const travado = () => !!(existente && !existente.liberado);
  // Campos que entram no comparativo "antes x depois" de uma correção.
  const RESUMO = ['trocoInicial', 'suprimento', 'trocoFinal', 'despesas', 'valeTransporte', 'credito', 'creditoParcelado', 'debito', 'pixLaranjinha', 'pixC6'];
  const resumoEnvio = (r) => ({ ...Object.fromEntries(RESUMO.map((k) => [k, r[k] || 0])), sangrias: somar(r.sangrias), outros: somar(r.outros) });
  let enviando = false;

  function vazio() {
    return { trocoInicial: 0, suprimento: 0, credito: 0, creditoParcelado: 0, debito: 0, pixLaranjinha: 0, pixC6: 0,
      trocoFinal: 0, despesas: 0, valeTransporte: 0, despesasDesc: '', sangrias: [], outros: [], contagem: {} };
  }
  const somar = (l) => (l || []).reduce((t, v) => t + (typeof v === 'number' ? v : v?.valor || 0), 0);
  // O que o operador lançou, por forma de recebimento.
  function contado(x) {
    const g = (k) => x[k] || 0;
    return {
      dinheiro: g('trocoFinal') + somar(x.sangrias) + g('despesas') + g('valeTransporte') - g('trocoInicial') - g('suprimento'),
      cartao: g('credito') + g('creditoParcelado') + g('debito') + somar(x.outros),
      pix: g('pixLaranjinha') + g('pixC6'),
      laranjinha: g('credito') + g('creditoParcelado') + g('debito') + g('pixLaranjinha'),
    };
  }
  // Envios antigos têm um campo pix só: entra como PIX da laranjinha.
  const migrar = (x) => (x.pix && x.pixLaranjinha == null && x.pixC6 == null ? { ...x, pixLaranjinha: x.pix } : x);
  const idDoc = (data, n) => `${data}_cx${n}`;
  const dataSel = () => $('#f-data').value;

  function anteriores(data, n) {
    return registros.filter((r) => r.caixa === n && r.data < data).sort((a, b) => b.data.localeCompare(a.data));
  }
  function trocoOntem(data, n) {
    const ant = anteriores(data, n).find((r) => r.trocoFinal || r.trocoInicial);
    if (ant) return { data: ant.data, valor: ant.trocoFinal || ant.trocoInicial };
    const u = perfil?.caixas?.[n]?.ultimoTroco;
    return u && u.data < data ? u : null;
  }
  function escolherCaixa(n) {
    caixa = n;
    $$('#f-caixas button').forEach((b) => b.setAttribute('aria-checked', String(+b.dataset.cx === n)));
    carregar();
  }

  function carregar() {
    const data = dataSel();
    existente = caixa ? registros.find((r) => r.id === idDoc(data, caixa)) : null;
    const rascunho = caixa && !travado() ? lerLocal(`rascunho:${idDoc(data, caixa)}`, null) : null;
    if (rascunho) c = { ...vazio(), ...migrar(rascunho) };
    else if (existente) c = { ...vazio(), ...migrar(JSON.parse(JSON.stringify(existente))) };
    else {
      c = vazio();
      const t = caixa && trocoOntem(data, caixa);
      if (t) c.trocoInicial = t.valor;
    }
    CAMPOS.forEach((k) => ($(`#f-${k}`).value = paraCampo(c[k])));
    $('#f-just').value = c.justificativa || '';
    $('#f-despesasDesc').value = c.despesasDesc || '';
    renderSublistas();
    $('#contagem').hidden = true;
    const t = caixa && trocoOntem(data, caixa);
    $('#dica-troco').textContent = t ? `fechou ${dataBR(t.data).slice(0, 5)} com ${formatar(t.valor)}` : 'o que havia na gaveta ao abrir';
    const ed = $('#f-editando');
    ed.hidden = !existente && !rascunho;
    ed.textContent = rascunho ? 'Rascunho recuperado deste aparelho. Ainda não foi enviado.'
      : travado() ? `Enviado por ${existente.operador || 'alguém'} às ${hora(existente.enviadoEm)}. O envio está travado: para corrigir, peça ao gerente para liberar.`
      : existente ? `O gerente liberou a correção. Corrija e envie de novo; o envio anterior fica registrado para o gerente.` : '';
    atualizar();
  }

  function renderCaixas() {
    const data = dataSel();
    $('#f-caixas').innerHTML = Array.from({ length: loja.qtdCaixas }, (_, i) => i + 1).map((n) => {
      const r = registros.find((x) => x.id === idDoc(data, n));
      return `<button type="button" role="radio" aria-checked="${n === caixa}" data-cx="${n}" id="f-cx${n}">
        <b>Caixa ${n}</b><small>${r ? 'enviado ' + hora(r.enviadoEm) : 'não enviado'}</small></button>`;
    }).join('');
  }

  function renderSublistas() {
    $('#lista-sangrias').innerHTML = c.sangrias.map((v, j) => `
      <div class="linha"><span>Sangria ${j + 1}</span>
        <div class="item" style="grid-template-columns:1fr 32px"><input class="moeda" id="f-s${j}" data-lista="sangrias" data-j="${j}" inputmode="decimal" value="${paraCampo(v)}" aria-label="Sangria ${j + 1}">
        <button type="button" data-rem="sangrias" data-j="${j}" aria-label="Remover sangria">×</button></div></div>`).join('');
    $('#lista-outros').innerHTML = c.outros.map((o, j) => `
      <div class="item"><input id="f-o${j}d" data-lista="outros" data-j="${j}" data-campo="desc" value="${esc(o.desc)}" placeholder="Crediário, cheque..." aria-label="Descrição">
        <input class="moeda" id="f-o${j}v" data-lista="outros" data-j="${j}" data-campo="valor" inputmode="decimal" value="${paraCampo(o.valor)}" aria-label="Valor">
        <button type="button" data-rem="outros" data-j="${j}" aria-label="Remover">×</button></div>`).join('');
  }

  function renderContagem() {
    $('#contagem').innerHTML = `<table><tbody>${DENOMINACOES.map((d) => `
      <tr><td>${formatar(d, false)}</td><td><input type="number" min="0" step="1" id="f-den${d}" data-den="${d}" value="${c.contagem[d] || ''}" placeholder="0" inputmode="numeric" aria-label="Quantidade de ${formatar(d)}"></td>
      <td id="f-sub${d}">${formatar(d * (c.contagem[d] || 0), false)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="2">Total contado</td><td id="f-contado">${formatar(totalContagem(c.contagem), false)}</td></tr></tfoot></table>
      <div class="acoes" style="margin-top:6px"><button type="button" class="mini" id="btn-usar">Usar como troco final</button></div>`;
  }

  // ---------- resultado (sem diferença: o operador não vê o sistema) ----------
  const preenchido = () => !!(c.trocoFinal || c.credito || c.creditoParcelado || c.debito || c.pixLaranjinha || c.pixC6 || c.sangrias.some(Boolean));
  function aplicarTrava() {
    const t = travado();
    $$('#form fieldset').forEach((fs, i) => { if (i > 0) fs.disabled = t; });
  }
  function atualizar() {
    aplicarTrava();
    const ct = contado(c);
    const res = caixa && travado() ? resultados[idDoc(dataSel(), caixa)] : null;
    const mostrar = (id, v, d) => { $(id).textContent = res ? sinal(d) : formatar(v); $(id).className = res ? (Math.abs(d) <= loja.tolerancia ? '' : d < 0 ? 'neg' : 'pos') : ''; };
    mostrar('#res-din', ct.dinheiro, res?.dinheiro); mostrar('#res-cartao', ct.cartao, res?.cartao); mostrar('#res-pix', ct.pix, res?.pix);
    $('#res-titulo-din').textContent = res ? 'Diferença no dinheiro' : 'Dinheiro que entrou';
    $('#res-titulo-cartao').textContent = res ? 'Diferença no cartão' : 'Cartão';
    $('#res-titulo-pix').textContent = res ? 'Diferença no PIX' : 'PIX';
    $('#res-total').hidden = !res;
    if (res) $('#res-total').textContent = res.status === 'ok' ? `Caixa confere (${sinal(res.total)})` : `${res.status === 'falta' ? 'Falta' : 'Sobra'} de R$ ${formatar(Math.abs(res.total), false)}`;
    $('#f-totalLaranjinha').textContent = formatar(ct.laranjinha, false);
    $('#linha-despesasDesc').hidden = !c.despesas && !c.despesasDesc;
    const st = !caixa ? 'semVenda' : res ? (res.status === 'ok' ? 'ok' : res.status === 'falta' ? 'grave' : 'atencao') : travado() ? 'ok' : preenchido() ? 'pendente' : 'semVenda';
    const rotulo = !caixa ? 'Escolha o caixa' : res ? 'Resultado do caixa (conferido com o sistema)'
      : travado() ? `Enviado às ${hora(existente.enviadoEm)}. O resultado aparece aqui quando o gerente conferir com o sistema`
      : st === 'pendente' ? 'Pronto para enviar' : 'Lance o que você contou';
    $('#res-card').className = 'res-card r-' + st;
    $('#res-rotulo').textContent = rotulo;
    $('#barra-movel').className = 'barra-movel r-' + st;
    $('#bm-rotulo').textContent = rotulo;
    $('#bm-valor').textContent = res ? sinal(res.total) : '';
    validarEnvio();
  }

  function validarEnvio() {
    const faltas = [];
    if (!podeEscrever) faltas.push('sem permissão para enviar');
    if (!$('#f-operador').value.trim()) faltas.push('seu nome');
    if (!caixa) faltas.push('o caixa');
    if (!dataSel()) faltas.push('a data');
    if (caixa && travado()) {
      $('#btn-enviar').disabled = true;
      $('#enviar-nota').textContent = 'Já enviado. Para corrigir, peça ao gerente para liberar a correção.';
      return;
    }
    if (caixa && !preenchido()) faltas.push('os valores da gaveta e da maquininha');
    if (c.despesas && !(c.despesasDesc || '').trim()) faltas.push('a descrição da despesa');
    $('#btn-enviar').disabled = enviando || faltas.length > 0;
    $('#enviar-nota').textContent = faltas.length ? 'Falta: ' + faltas.join(', ') + '.'
      : existente ? 'Correção liberada pelo gerente: vai substituir o envio anterior (ele fica registrado).'
      : 'Envie ANTES de fechar o caixa no Anglo. Depois de enviado, só o gerente libera correção.';
  }

  function guardarRascunho() {
    if (!caixa) return;
    clearTimeout(guardarRascunho.t);
    guardarRascunho.t = setTimeout(() => {
      gravarLocal(`rascunho:${idDoc(dataSel(), caixa)}`, { ...c, justificativa: $('#f-just').value });
    }, 400);
  }

  // ---------- eventos do formulário ----------
  $('#form').addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'f-operador') { gravarLocal('operador', t.value); validarEnvio(); return; }
    if (t.id === 'f-data') return;
    if (t.id === 'f-despesasDesc') { c.despesasDesc = t.value; guardarRascunho(); validarEnvio(); return; }
    if (t.dataset.den) {
      c.contagem[t.dataset.den] = Math.max(0, parseInt(t.value, 10) || 0);
      $(`#f-sub${t.dataset.den}`).textContent = formatar(+t.dataset.den * c.contagem[t.dataset.den], false);
      $('#f-contado').textContent = formatar(totalContagem(c.contagem), false);
    } else if (t.dataset.lista === 'sangrias') c.sangrias[+t.dataset.j] = paraCentavos(t.value);
    else if (t.dataset.lista === 'outros') {
      const it = c.outros[+t.dataset.j];
      if (t.dataset.campo === 'desc') it.desc = t.value; else it.valor = paraCentavos(t.value);
    } else if (t.dataset.k) c[t.dataset.k] = paraCentavos(t.value);
    guardarRascunho();
    atualizar();
  });
  $('#form').addEventListener('focusout', (e) => {
    const t = e.target;
    if (t.classList.contains('moeda') && t.value.trim()) t.value = paraCampo(paraCentavos(t.value)) || '0,00';
  });
  $('#form').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.cx) return escolherCaixa(+b.dataset.cx);
    if (b.dataset.rem) {
      c[b.dataset.rem].splice(+b.dataset.j, 1);
      renderSublistas(); guardarRascunho(); atualizar();
    } else if (b.id === 'btn-add-sangria' || b.id === 'btn-add-outro') {
      const lista = b.id === 'btn-add-sangria' ? 'sangrias' : 'outros';
      if (lista === 'sangrias') c.sangrias.push(0); else c.outros.push({ desc: '', valor: 0 });
      renderSublistas();
      $(lista === 'sangrias' ? `#f-s${c.sangrias.length - 1}` : `#f-o${c.outros.length - 1}d`).focus();
    } else if (b.id === 'btn-contar') {
      const el = $('#contagem');
      if (el.hidden) renderContagem();
      el.hidden = !el.hidden;
    } else if (b.id === 'btn-usar') {
      c.trocoFinal = totalContagem(c.contagem);
      $('#f-trocoFinal').value = paraCampo(c.trocoFinal) || '0,00';
      guardarRascunho(); atualizar();
    }
  });
  $('#f-data').addEventListener('change', () => { renderCaixas(); carregar(); renderHoje(); });
  $('#f-just').addEventListener('input', () => { guardarRascunho(); validarEnvio(); });

  $('#btn-enviar').addEventListener('click', async () => {
    if (enviando) return;
    validarEnvio();
    if ($('#btn-enviar').disabled) return;
    const atual = registros.find((x) => x.id === idDoc(dataSel(), caixa));
    if (atual && !atual.liberado) { existente = atual; carregar(); avisar('Este caixa já foi enviado. Peça ao gerente para liberar a correção.'); return; }
    const data = dataSel();
    const id = idDoc(data, caixa);
    const anterior = registros.find((x) => x.id === id);
    const corpo = {
      data, caixa, operador: $('#f-operador').value.trim(),
      ...Object.fromEntries(CAMPOS.map((k) => [k, c[k] || 0])),
      pix: (c.pixLaranjinha || 0) + (c.pixC6 || 0),
      sangrias: c.sangrias.filter(Boolean),
      outros: c.outros.filter((o) => o.valor || o.desc),
      cego: true, status: 'enviado',
      justificativa: $('#f-just').value.trim(),
      despesasDesc: c.despesas ? (c.despesasDesc || '').trim() : '',
      enviadoEm: new Date().toISOString(),
      reenvios: anterior ? [...(anterior.reenvios || []), { enviadoEm: anterior.enviadoEm, operador: anterior.operador,
        ...(anterior.diferenca != null ? { diferenca: anterior.diferenca } : {}),
        ...(anterior.liberado ? { liberadoEm: anterior.liberado.em } : {}), valores: resumoEnvio(anterior) }].slice(-10) : [],
    };
    if (anterior) corpo.corrigido = true;
    if (totalContagem(c.contagem)) corpo.contagem = c.contagem;
    const botao = $('#btn-enviar');
    enviando = true;
    botao.disabled = true;
    botao.textContent = 'Enviando…';
    try {
      if (banco) {
        await banco.salvar(id, corpo);
        // O banco pode demorar a devolver o envio; sem isto o formulário recarregava
        // vazio e um segundo clique gravava um fechamento em branco por cima.
        registros = [{ id, ...corpo }, ...registros.filter((x) => x.id !== id)].sort((a, b) => b.data.localeCompare(a.data));
      } else {
        registros = [{ id, ...corpo }, ...registros.filter((x) => x.id !== id)].sort((a, b) => b.data.localeCompare(a.data));
        gravarLocal('registros', registros);
        render();
      }
      clearTimeout(guardarRascunho.t); // um rascunho atrasado não pode reaparecer depois do envio
      apagarLocal(`rascunho:${id}`);
      avisar(banco ? `Caixa ${caixa} de ${dataBR(data)} enviado.`
        : `ATENÇÃO: Caixa ${caixa} de ${dataBR(data)} NÃO chegou na loja — ficou salvo só neste computador. Entre na conta Claude da loja e recarregue; ele sobe sozinho.`);
      existente = { id, ...corpo };
      carregar();
    } catch (err) {
      if (err?.code === 'invalid_argument') { podeEscrever = false; avisar('Seu acesso não permite enviar. Peça acesso de Colaborador ao gerente.'); }
      else avisar('Não foi possível enviar. Confira a internet e tente de novo; os valores continuam aqui.');
    } finally {
      enviando = false;
      botao.textContent = 'Enviar fechamento';
      validarEnvio();
    }
  });

  // ---------- faixa "hoje" e conferência ----------
  function renderHoje() {
    const data = dataSel();
    const d = dataObj(data);
    const itens = Array.from({ length: loja.qtdCaixas }, (_, i) => i + 1).map((n) => {
      const r = registros.find((x) => x.id === idDoc(data, n));
      if (!r) return `<span class="hoje-cx">Caixa ${n}: falta enviar</span>`;
      const res = resultados[r.id];
      if (!res || r.liberado) return `<span class="hoje-cx st-ok">Caixa ${n}: enviado ${hora(r.enviadoEm)}</span>`;
      const cls = res.status === 'ok' ? 'st-ok' : res.status === 'falta' ? 'st-falta' : 'st-sobra';
      return `<span class="hoje-cx ${cls}">Caixa ${n} <b>${sinal(res.total)}</b></span>`;
    }).join('');
    $('#hoje').innerHTML = `<span>${DIAS[d.getDay()]}, ${dataBR(data)}:</span>${itens}`;
  }

  function renderConferencia() {
    const filtro = $('#c-filtro').value;
    const tol = loja.tolerancia;
    const lista = registros.filter((r) => filtro === 'todos' || (r.status !== 'semVenda' && Math.abs(r.diferenca) > tol));
    const porDia = new Map();
    for (const r of lista) { if (!porDia.has(r.data)) porDia.set(r.data, []); porDia.get(r.data).push(r); }
    const ultimos30 = registros.filter((r) => (dataObj(hoje()) - dataObj(r.data)) / 864e5 <= 30);
    const graves = ultimos30.filter((r) => r.nivel === 'grave').length;
    $('#c-resumo').textContent = registros.length
      ? `${ultimos30.length} envios nos últimos 30 dias, ${graves} com diferença alta.`
      : 'Nenhum fechamento enviado ainda.';
    $('#c-lista').innerHTML = [...porDia.entries()].slice(0, 60).map(([data, itens]) => {
      const d = dataObj(data);
      return `<section class="c-dia"><h2>${DIAS[d.getDay()]}, ${dataBR(data)}</h2><div class="c-itens">${
        itens.sort((a, b) => a.caixa - b.caixa).map((r) => {
          const cls = r.status === 'semVenda' ? '' : Math.abs(r.diferenca) <= tol ? 'st-ok' : r.diferenca < 0 ? 'neg' : 'pos';
          const alertas = (r.dicas || []).slice(0, 2).map((x) => `<span class="conf conf-${x.confianca}">${CONF[x.confianca]}</span> ${esc(x.titulo)}`).join(' · ');
          return `<button type="button" class="c-item" data-abrir="${r.data}|${r.caixa}">
            <span class="c-cx">Caixa ${r.caixa}</span>
            <span>${esc(r.operador || '—')} · ${hora(r.enviadoEm)}${r.reenvios?.length ? ` · reenviado ${r.reenvios.length}x` : ''}${r.recontado ? ' · recontou' : ''}</span>
            <span class="c-dif ${cls}">${r.status === 'semVenda' ? 'sem venda' : sinal(r.diferenca)}</span>
            ${r.justificativa ? `<span class="c-det">“${esc(r.justificativa)}”</span>` : ''}
            ${alertas ? `<span class="c-alertas">${alertas}</span>` : ''}
          </button>`;
        }).join('')}</div></section>`;
    }).join('') || '<p class="vazio-msg">Nada para mostrar.</p>';
  }
  $('#c-filtro').onchange = renderConferencia;
  $('#barra-movel').onclick = () => $('#resultado').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  $('#c-lista').addEventListener('click', (e) => {
    const b = e.target.closest('[data-abrir]');
    if (!b) return;
    const [data, n] = b.dataset.abrir.split('|');
    $('#f-data').value = data;
    renderCaixas();
    trocarAba('lancar');
    escolherCaixa(+n);
    renderHoje();
  });


  // ---------- calendário do mês ----------
  const mesCal = () => $('#cal-mes').value || hoje().slice(0, 7);
  function renderCalendario() {
    const mes = mesCal();
    const [a, m] = mes.split('-').map(Number);
    const tol = loja.tolerancia;
    const doMes = registros.filter((r) => r.data.startsWith(mes));
    const porDia = {};
    doMes.forEach((r) => ((porDia[r.data] ??= {})[r.caixa] = r));

    // resumo do mês
    const fora = doMes.filter((r) => r.status !== 'semVenda' && Math.abs(r.diferenca) > tol);
    const faltas = fora.filter((r) => r.diferenca < 0), sobras = fora.filter((r) => r.diferenca > 0);
    const soma = (l) => l.reduce((t, r) => t + r.diferenca, 0);
    const liquido = doMes.filter((r) => r.status !== 'semVenda').reduce((t, r) => t + r.diferenca, 0);
    const porCaixa = Array.from({ length: loja.qtdCaixas }, (_, i) => i + 1).map((n) => {
      const l = doMes.filter((r) => r.caixa === n && r.status !== 'semVenda');
      return { n, total: l.reduce((t, r) => t + r.diferenca, 0), envios: l.length };
    });
    $('#cal-kpis').innerHTML = `
      <div class="kpi"><span>Faltas no mês</span><strong class="neg">${formatar(soma(faltas))}</strong><small>${faltas.length} ${faltas.length === 1 ? 'fechamento' : 'fechamentos'} acima de ${formatar(tol)}</small></div>
      <div class="kpi"><span>Sobras no mês</span><strong class="pos">${formatar(soma(sobras))}</strong><small>${sobras.length} ${sobras.length === 1 ? 'fechamento' : 'fechamentos'}</small></div>
      <div class="kpi"><span>Saldo do mês</span><strong class="${liquido < 0 ? 'neg' : liquido > 0 ? 'pos' : ''}">${sinal(liquido)}</strong><small>${doMes.length} envios</small></div>
      <div class="kpi"><span>Por caixa</span><small>${porCaixa.map((c) => `Caixa ${c.n}: <b class="${c.total < 0 ? 'neg' : c.total > 0 ? 'pos' : ''}">${sinal(c.total)}</b> (${c.envios})`).join('<br>')}</small></div>`;

    // grade seg–sáb (domingo só se houver envio)
    const temDomingo = doMes.some((r) => dataObj(r.data).getDay() === 0);
    const cols = temDomingo ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6];
    const el = $('#calendario');
    el.style.setProperty('--cols', cols.length);
    let html = cols.map((c) => `<div class="cal-cab">${DIAS[c].slice(0, 3)}</div>`).join('');
    const ultimo = new Date(a, m, 0).getDate();
    let primeiro = true;
    const hj = hoje();
    for (let d = 1; d <= ultimo; d++) {
      const iso = `${mes}-${String(d).padStart(2, '0')}`;
      const pos = cols.indexOf(dataObj(iso).getDay());
      if (pos < 0) continue;
      if (primeiro) { html += '<div class="cal-dia fora"></div>'.repeat(pos); primeiro = false; }
      const envios = porDia[iso];
      if (!envios) { html += `<div class="cal-dia vazio"><span class="cal-num">${d}</span></div>`; continue; }
      const linhas = Array.from({ length: loja.qtdCaixas }, (_, i) => i + 1).map((n) => {
        const r = envios[n];
        if (!r) return `<span class="cal-cx st-pendente"><span>cx${n}</span><span>${iso < hj ? 'não enviou' : '—'}</span></span>`;
        const st = r.status === 'semVenda' ? 'semVenda' : Math.abs(r.diferenca) <= tol ? 'ok' : r.diferenca < 0 ? 'falta' : 'sobra';
        return `<button type="button" class="cal-cx st-${st}" data-abrir="${r.data}|${r.caixa}" title="${esc(r.operador || '')}"><span>cx${n}</span><span>${st === 'semVenda' ? 'sem venda' : sinal(r.diferenca)}</span></button>`;
      }).join('');
      const totalDia = Object.values(envios).filter((r) => r.status !== 'semVenda').reduce((t, r) => t + r.diferenca, 0);
      html += `<div class="cal-dia"><span class="cal-num">${d}<small class="${totalDia < -tol ? 'neg' : totalDia > tol ? 'pos' : ''}">${sinal(totalDia)}</small></span>${linhas}</div>`;
    }
    el.innerHTML = html;
  }
  $('#cal-mes').addEventListener('change', renderCalendario);
  const moverMes = (k) => {
    const [a, m] = mesCal().split('-').map(Number);
    const d = new Date(a, m - 1 + k, 1);
    $('#cal-mes').value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    renderCalendario();
  };
  $('#cal-ant').onclick = () => moverMes(-1);
  $('#cal-prox').onclick = () => moverMes(1);
  $('#calendario').addEventListener('click', (e) => {
    const b = e.target.closest('[data-abrir]');
    if (!b) return;
    const [data, n] = b.dataset.abrir.split('|');
    $('#f-data').value = data;
    renderCaixas();
    trocarAba('lancar');
    escolherCaixa(+n);
    renderHoje();
  });

  function render() {
    renderCaixas();
    renderHoje();
    if (!$('#aba-conferir').hidden) renderConferencia();
    if (!$('#aba-calendario').hidden) renderCalendario();
    // Atualiza o aviso de envio existente sem apagar o que a pessoa está digitando.
    if (caixa) {
      const antes = travado();
      existente = registros.find((r) => r.id === idDoc(dataSel(), caixa)) || null;
      if (travado() !== antes) carregar(); else atualizar();
    }
  }

  function trocarAba(nome) {
    $$('.aba').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === nome));
    $$('.painel').forEach((p) => (p.hidden = p.id !== 'aba-' + nome));
    $('#barra-movel').hidden = nome !== 'lancar';
    if (nome === 'conferir') renderConferencia();
    if (nome === 'calendario') renderCalendario();
    window.scrollTo(0, 0);
  }
  $$('.aba').forEach((b) => (b.onclick = () => trocarAba(b.dataset.aba)));

  // ---------- início ----------
  $('#f-data').value = hoje();
  $('#f-operador').value = lerLocal('operador', '');
  renderCaixas();
  renderHoje();
  atualizar();
  $('#cal-mes').value = hoje().slice(0, 7);
  conectar();
})();
