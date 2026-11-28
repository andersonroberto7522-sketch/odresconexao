  let logado = false;
  let perfilAtual = {};
  let dados = {records: [], stores: []};
  let registrosFiltrados = [];
  let registroEditando = null;
  let usuariosCarregados = [];
  let intervaloAtualizacaoAutomatica = null;
  let atualizacaoAutomaticaEmAndamento = false;


  const CHAVE_TEMA = 'conexao_odres9_tema_v1';
  function aplicarTema(tema) {
    const escolhido = tema === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', escolhido);
    try { localStorage.setItem(CHAVE_TEMA, escolhido); } catch (e) {}
    const botao = document.getElementById('btnTema');
    if (botao) {
      botao.textContent = escolhido === 'dark' ? '☀️ Modo claro' : '🌙 Modo escuro';
      botao.setAttribute('aria-label', escolhido === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro');
    }
  }
  function alternarTema() {
    const atual = document.documentElement.getAttribute('data-theme') || 'light';
    aplicarTema(atual === 'dark' ? 'light' : 'dark');
  }
  (function iniciarTema() {
    let salvo = 'dark';
    try { salvo = localStorage.getItem(CHAVE_TEMA) || 'dark'; } catch (e) {}
    aplicarTema(salvo);
  })();

  // As lojas vêm do servidor (GET /api/stores e respostas de login/dados).
  function definirLojas(lojas) {
    if (!Array.isArray(lojas) || !lojas.length) return;
    ['loja', 'novaLoja', 'editarLoja', 'cadLoja'].forEach(id => preencherSelect(id, lojas));
  }

  function textoSeguro(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, caractere => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[caractere]);
  }

  function mensagem(id, texto, sucesso = false) {
    const el = document.getElementById(id);
    el.textContent = texto || '';
    el.className = sucesso ? 'sucesso' : 'mensagem';
  }

  function preencherSelect(id, valores, incluirVazio = false, textoVazio = '') {
    const el = document.getElementById(id);
    const atual = el.value;

    el.innerHTML = '';

    if (incluirVazio) {
      const opcao = document.createElement('option');
      opcao.value = '';
      opcao.textContent = textoVazio;
      el.appendChild(opcao);
    }

    valores.forEach(valor => {
      const opcao = document.createElement('option');
      opcao.value = valor;
      opcao.textContent = valor;
      el.appendChild(opcao);
    });

    if ([...el.options].some(o => o.value === atual)) {
      el.value = atual;
    }
  }

  function normalizar(texto) {
    return String(texto || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function moeda(valor) {
    return Number(valor || 0).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL'
    });
  }

  function dataHoje() {
    const d = new Date();
    const ano = d.getFullYear();
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    const dia = String(d.getDate()).padStart(2, '0');
    return `${ano}-${mes}-${dia}`;
  }

  function mostrarRedefinicao() {
    document.getElementById('redefinicao').classList.remove('hidden');
    document.getElementById('resetLogin').value =
      document.getElementById('username').value;
    mensagem('msgReset', '');
  }

  function ocultarRedefinicao() {
    document.getElementById('redefinicao').classList.add('hidden');
  }

  async function redefinirSenha() {
    const login = document.getElementById('resetLogin').value.trim();
    const cpf = document.getElementById('resetCpf').value;
    const senha = document.getElementById('resetSenha').value;
    const confirmar = document.getElementById('resetConfirmar').value;

    if (!login || !cpf || !senha || !confirmar) {
      mensagem('msgReset', 'Preencha todos os campos.');
      return;
    }

    if (senha.length < 8) {
      mensagem('msgReset', 'A senha deve ter pelo menos 8 caracteres.');
      return;
    }

    if (senha !== confirmar) {
      mensagem('msgReset', 'As senhas não conferem.');
      return;
    }

    try {
      const r = await api.redefinirSenha({ username: login, cpf, password: senha });
      mensagem('msgReset', r.message || 'Senha redefinida com sucesso.', true);

      document.getElementById('username').value = login;
      document.getElementById('password').value = '';
      document.getElementById('resetSenha').value = '';
      document.getElementById('resetConfirmar').value = '';
      document.getElementById('resetCpf').value = '';

    } catch(e) {
      mensagem('msgReset', e.message || 'Erro ao redefinir senha.');
    }
  }

  async function entrar() {
    const botao = document.getElementById('btnEntrar');
    botao.disabled = true;
    mensagem('erroLogin', '');

    try {
      const login = document.getElementById('username').value.trim();
      const senha = document.getElementById('password').value;

      if (!login || !senha) {
        throw new Error('Informe login e senha.');
      }

      const r = await api.entrar(login, senha);
      document.getElementById('password').value = '';
      await ativarAplicacao(r.profile, r.stores);

    } catch(e) {
      mensagem('erroLogin', e.message || 'Não foi possível entrar.');
    } finally {
      botao.disabled = false;
    }
  }

  async function ativarAplicacao(profile, lojas) {
    perfilAtual = profile || {};
    logado = true;
    definirLojas(lojas);

    document.getElementById('login').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');

    document.getElementById('identificacaoUsuario').textContent =
      perfilAtual.username + ' | ' + perfilAtual.role +
      (perfilAtual.store ? ' | ' + perfilAtual.store : '');

    const supervisor = perfilAtual.role === 'Supervisor';
    const gerente = perfilAtual.role === 'Gerente';
    const vendedor = perfilAtual.role === 'Vendedor';

    document.getElementById('campoLoja').classList.toggle('hidden', !supervisor);

    if (!supervisor) {
      document.getElementById('loja').value = perfilAtual.store;
      document.getElementById('loja').disabled = true;
    } else {
      document.getElementById('loja').disabled = false;
    }

    document.getElementById('vendedor').value = perfilAtual.seller || '';
    document.getElementById('vendedor').readOnly = vendedor;
    document.getElementById('btnUsuarios').classList.toggle(
      'hidden', !(supervisor || gerente)
    );

    await atualizarDados();
    abrirAba('painel');
    iniciarAtualizacaoAutomatica();
  }

  // Atualiza os dados automaticamente sem recarregar a página ou encerrar a sessão.
  // O intervalo é de 30 segundos e respeita formulários que estejam sendo editados.
  function iniciarAtualizacaoAutomatica() {
    if (intervaloAtualizacaoAutomatica) return;

    intervaloAtualizacaoAutomatica = setInterval(async () => {
      if (!logado || document.hidden || atualizacaoAutomaticaEmAndamento) return;

      const abas = ['painel', 'cadastro', 'registros', 'meuUsuario', 'usuarios'];
      const abaAtiva = abas.find(id =>
        !document.getElementById(id).classList.contains('hidden')
      );

      // Não mexe nos dados enquanto o usuário estiver preenchendo ou editando formulários.
      if (abaAtiva === 'cadastro' || abaAtiva === 'meuUsuario') return;
      if (abaAtiva === 'usuarios' &&
          !document.getElementById('formEditarUsuario').classList.contains('hidden')) return;

      const elementoAtivo = document.activeElement;
      if (elementoAtivo && ['INPUT', 'SELECT', 'TEXTAREA'].includes(elementoAtivo.tagName)) return;

      atualizacaoAutomaticaEmAndamento = true;
      try {
        if (abaAtiva === 'usuarios') {
          await carregarUsuarios();
        } else {
          await atualizarDados();
        }
      } catch (e) {
        // Uma falha momentânea não encerra a sessão nem interrompe as próximas atualizações.
        console.warn('Atualização automática não concluída:', e);
      } finally {
        atualizacaoAutomaticaEmAndamento = false;
      }
    }, 30000);
  }

  function pararAtualizacaoAutomatica() {
    if (intervaloAtualizacaoAutomatica) {
      clearInterval(intervaloAtualizacaoAutomatica);
      intervaloAtualizacaoAutomatica = null;
    }
    atualizacaoAutomaticaEmAndamento = false;
  }

  // Ao abrir a página, tenta retomar a sessão (cookie HttpOnly) sem pedir login de novo.
  async function restaurarSessao() {
    try {
      const r = await api.eu();
      await ativarAplicacao(r.profile, r.stores);
    } catch(e) {
      if (e.status === 401) return; // sem sessão: mostra o login normalmente
      mensagem('erroLogin', 'Não foi possível validar sua sessão: ' + (e.message || 'falha temporária') +
        '. Atualize a página para tentar novamente.');
    }
  }

  function voltarAoLogin(aviso) {
    pararAtualizacaoAutomatica();
    logado = false;
    perfilAtual = {};
    dados = {records: [], stores: []};
    registrosFiltrados = [];

    document.getElementById('app').classList.add('hidden');
    document.getElementById('login').classList.remove('hidden');
    document.getElementById('password').value = '';
    document.getElementById('username').value = '';
    mostrarAuth('entrar');
    mensagem('erroLogin', aviso || '');
  }

  async function sair() {
    try { await api.sair(); } catch(e) { /* o cookie expira de qualquer forma */ }
    voltarAoLogin('');
  }

  api.aoExpirarSessao(() => {
    if (logado) voltarAoLogin('Sua sessão expirou. Entre novamente.');
  });

  async function atualizarDados() {
    const r = await api.dados();

    if (!r || !Array.isArray(r.records)) {
      throw new Error('Não foi possível carregar os registros.');
    }

    dados = r;
    perfilAtual = r.profile || perfilAtual;
    definirLojas(r.stores);

    atualizarPainel();
    prepararFiltros();
    aplicarFiltros();
  }

  function atualizarPainel() {
    const registros = dados.records || [];
    const hoje = dataHoje();
    const mesAtual = hoje.slice(0, 7);
    const registrosDiarios = registros.filter(x => String(x.callDate || '').slice(0, 10) === hoje);
    const registrosMensais = registros.filter(x => String(x.callDate || '').slice(0, 7) === mesAtual);

    const ehVenda = x => normalizar(x.purchased) === 'sim';
    const ehAgendamento = x => Boolean(x.appointmentDate) ||
      normalizar(x.outcome).includes('agendamento');
    const valorVenda = x => Number(x.saleValue || 0);
    const nomeLoja = x => String(x.store || x.loja || 'Loja não informada').trim() || 'Loja não informada';
    const nomeVendedor = x => String(x.seller || x.vendedor || 'Sem vendedor').trim() || 'Sem vendedor';

    function atualizarIndicadores(lista, prefixo) {
      const vendasPeriodo = lista.filter(ehVenda);
      const agendamentosPeriodo = lista.filter(ehAgendamento);
      const faturamentoPeriodo = vendasPeriodo.reduce((soma, x) => soma + valorVenda(x), 0);
      const ids = prefixo === 'diario'
        ? ['totalLigacoes', 'totalAgendamentos', 'totalVendas', 'totalFaturamento']
        : ['mensalLigacoes', 'mensalAgendamentos', 'mensalVendas', 'mensalFaturamento'];
      document.getElementById(ids[0]).textContent = lista.length;
      document.getElementById(ids[1]).textContent = agendamentosPeriodo.length;
      document.getElementById(ids[2]).textContent = vendasPeriodo.length;
      document.getElementById(ids[3]).textContent = moeda(faturamentoPeriodo);
    }

    atualizarIndicadores(registrosDiarios, 'diario');
    atualizarIndicadores(registrosMensais, 'mensal');
    document.getElementById('dataResumoDiario').textContent =
      new Date(hoje + 'T12:00:00').toLocaleDateString('pt-BR', {weekday:'long', day:'2-digit', month:'long'});
    document.getElementById('mesResumoMensal').textContent =
      new Date(mesAtual + '-15T12:00:00').toLocaleDateString('pt-BR', {month:'long', year:'numeric'});

    function acumular(lista, chaveFn) {
      const grupos = {};
      lista.forEach(x => {
        const chave = chaveFn(x);
        if (!grupos[chave]) grupos[chave] = {ligacoes: 0, agendamentos: 0, vendas: 0, valor: 0};
        grupos[chave].ligacoes++;
        if (ehAgendamento(x)) grupos[chave].agendamentos++;
        if (ehVenda(x)) {
          grupos[chave].vendas++;
          grupos[chave].valor += valorVenda(x);
        }
      });
      return Object.entries(grupos).sort((a, b) =>
        b[1].vendas - a[1].vendas || b[1].valor - a[1].valor || b[1].ligacoes - a[1].ligacoes
      );
    }

    const lojasDiarias = acumular(registrosDiarios, nomeLoja);
    const lojasMensais = acumular(registrosMensais, nomeLoja);

    function renderResumoLojas(itens, alvo) {
      document.getElementById(alvo).innerHTML = itens.length
        ? itens.map(([nome, r]) => `
            <div class="card-loja-periodo">
              <h4>${textoSeguro(nome)}</h4>
              <p>Ligações: <strong>${r.ligacoes}</strong></p>
              <p>Agendamentos: <strong>${r.agendamentos}</strong></p>
              <p>Vendas: <strong>${r.vendas}</strong></p>
              <p>Faturamento: <strong>${moeda(r.valor)}</strong></p>
            </div>
          `).join('')
        : '<p class="info">Nenhum registro neste período.</p>';
    }
    renderResumoLojas(lojasDiarias, 'resumoLojasDiario');
    renderResumoLojas(lojasMensais, 'resumoLojasMensal');

    function montarRanking(itens, alvo, incluirLoja = false) {
      document.getElementById(alvo).innerHTML = itens.length
        ? `<div class="scroll"><table class="tabela-ranking">
            <thead><tr><th>#</th><th>Vendedor/Loja</th>${incluirLoja ? '<th>Loja</th>' : ''}<th>Ligações</th><th>Agendamentos</th><th>Vendas</th><th>Faturamento</th></tr></thead>
            <tbody>${itens.map(([chave, r], i) => {
              const partes = incluirLoja ? chave.split('|||') : [chave, ''];
              const nome = partes[0];
              const loja = partes[1];
              return `
              <tr>
                <td class="posicao-ranking">${i + 1}º</td>
                <td><strong>${textoSeguro(nome)}</strong></td>
                ${incluirLoja ? `<td>${textoSeguro(loja)}</td>` : ''}
                <td>${r.ligacoes}</td>
                <td>${r.agendamentos}</td>
                <td>${r.vendas}</td>
                <td>${moeda(r.valor)}</td>
              </tr>
            `;
            }).join('')}</tbody>
          </table></div>`
        : '<p class="info">Nenhum registro cadastrado.</p>';
    }

    atualizarRankingsDiarios();
  }

  function atualizarRankingsDiarios() {
    const inicioEl = document.getElementById('dataInicialRanking');
    const fimEl = document.getElementById('dataFinalRanking');
    if (!inicioEl || !fimEl) return;
    const hoje = dataHoje();
    if (!inicioEl.value) inicioEl.value = hoje;
    if (!fimEl.value) fimEl.value = hoje;

    const inicio = inicioEl.value;
    const fim = fimEl.value;
    if (inicio > fim) {
      document.getElementById('rankingLojas').innerHTML =
        '<p class="info">A data inicial não pode ser posterior à data final.</p>';
      document.getElementById('ranking').innerHTML = '';
      return;
    }

    const registrosPeriodo = (dados.records || []).filter(x => {
      const data = String(x.callDate || '').slice(0, 10);
      return data && data >= inicio && data <= fim;
    });

    const ehVenda = x => normalizar(x.purchased) === 'sim';
    const ehAgendamento = x => Boolean(x.appointmentDate) ||
      normalizar(x.outcome).includes('agendamento');
    const valorVenda = x => Number(x.saleValue || 0);
    const nomeLoja = x => String(x.store || x.loja || 'Loja não informada').trim() || 'Loja não informada';
    const nomeVendedor = x => String(x.seller || x.vendedor || 'Sem vendedor').trim() || 'Sem vendedor';

    function agrupar(chaveFn) {
      const grupos = {};
      registrosPeriodo.forEach(x => {
        const chave = chaveFn(x);
        if (!grupos[chave]) grupos[chave] = {ligacoes: 0, agendamentos: 0, vendas: 0, valor: 0};
        grupos[chave].ligacoes++;
        if (ehAgendamento(x)) grupos[chave].agendamentos++;
        if (ehVenda(x)) {
          grupos[chave].vendas++;
          grupos[chave].valor += valorVenda(x);
        }
      });
      return Object.entries(grupos).sort((a, b) =>
        b[1].vendas - a[1].vendas || b[1].valor - a[1].valor || b[1].ligacoes - a[1].ligacoes
      );
    }

    const lojasPeriodo = agrupar(nomeLoja);
    const vendedoresPeriodo = agrupar(x => `${nomeVendedor(x)}|||${nomeLoja(x)}`);

    function renderizar(itens, alvo, incluirLoja = false) {
      const el = document.getElementById(alvo);
      el.innerHTML = itens.length
        ? `<div class="scroll"><table class="tabela-ranking">
            <thead><tr><th>#</th><th>${incluirLoja ? 'Vendedor' : 'Loja'}</th>${incluirLoja ? '<th>Loja</th>' : ''}<th>Ligações</th><th>Agendamentos</th><th>Vendas</th><th>Faturamento</th></tr></thead>
            <tbody>${itens.map(([chave, r], i) => {
              const partes = incluirLoja ? chave.split('|||') : [chave, ''];
              return `<tr>
                <td class="posicao-ranking">${i + 1}º</td>
                <td><strong>${textoSeguro(partes[0])}</strong></td>
                ${incluirLoja ? `<td>${textoSeguro(partes[1])}</td>` : ''}
                <td>${r.ligacoes}</td><td>${r.agendamentos}</td><td>${r.vendas}</td><td>${moeda(r.valor)}</td>
              </tr>`;
            }).join('')}</tbody></table></div>`
        : '<p class="info">Nenhum registro encontrado neste período.</p>';
    }

    renderizar(lojasPeriodo, 'rankingLojas');
    renderizar(vendedoresPeriodo, 'ranking', true);
  }

  function abrirAba(nome) {
    ['painel','cadastro','registros','meuUsuario','usuarios'].forEach(id => {
      document.getElementById(id).classList.add('hidden');
    });

    document.getElementById(nome).classList.remove('hidden');

    if (nome === 'registros') aplicarFiltros();
  }

  function novoRegistro() {
    registroEditando = null;
    limparFormularioRegistro();

    document.getElementById('tituloCadastro').textContent = 'Nova ligação';
    document.getElementById('btnSalvarRegistro').textContent = 'SALVAR REGISTRO';
    document.getElementById('btnCancelarRegistro').classList.add('hidden');
    document.getElementById('avisoEdicaoRegistro').classList.add('hidden');

    document.getElementById('dataLigacao').value = dataHoje();

    if (perfilAtual.role === 'Vendedor') {
      document.getElementById('vendedor').value = perfilAtual.seller;
      document.getElementById('vendedor').readOnly = true;
    } else {
      document.getElementById('vendedor').readOnly = false;
    }

    if (perfilAtual.role !== 'Supervisor') {
      document.getElementById('loja').value = perfilAtual.store;
    }

    abrirAba('cadastro');
  }

  function limparFormularioRegistro() {
    [
      'cliente','telefone','dataLigacao','horaLigacao',
      'dataAgendamento','horaAgendamento','observacoes'
    ].forEach(id => document.getElementById(id).value = '');

    document.getElementById('processo').value = 'Sem resposta';
    document.getElementById('comprou').value = 'Não';
    document.getElementById('valorVenda').value = '0';
    mensagem('msgCadastro', '');
  }

  function coletarRegistro() {
    return {
      store: document.getElementById('loja').value,
      seller: document.getElementById('vendedor').value.trim(),
      customer: document.getElementById('cliente').value.trim(),
      phone: document.getElementById('telefone').value.trim(),
      callDate: document.getElementById('dataLigacao').value,
      callTime: document.getElementById('horaLigacao').value,
      outcome: document.getElementById('processo').value,
      appointmentDate: document.getElementById('dataAgendamento').value,
      appointmentTime: document.getElementById('horaAgendamento').value,
      purchased: document.getElementById('comprou').value,
      saleValue: Number(document.getElementById('valorVenda').value || 0),
      notes: document.getElementById('observacoes').value.trim()
    };
  }

  async function salvarRegistro() {
    const botao = document.getElementById('btnSalvarRegistro');
    botao.disabled = true;
    mensagem('msgCadastro', '');

    try {
      const registro = coletarRegistro();

      if (!registro.customer || !registro.phone || !registro.seller) {
        throw new Error('Preencha cliente, telefone e vendedor.');
      }

      if (registro.purchased === 'Sim' && registro.saleValue <= 0) {
        const continuar = confirm(
          'O registro está marcado como compra, mas o valor da venda está zerado. Deseja continuar?'
        );

        if (!continuar) return;
      }

      if (registroEditando) {
        await api.atualizarRegistro(registroEditando, registro);
        mensagem('msgCadastro', 'Registro atualizado com sucesso!', true);
      } else {
        await api.criarRegistro(registro);
        mensagem('msgCadastro', 'Registro salvo com sucesso!', true);
      }

      await atualizarDados();
      cancelarEdicaoRegistro();
      abrirAba('registros');

    } catch(e) {
      mensagem('msgCadastro', e.message || 'Erro ao salvar registro.');
    } finally {
      botao.disabled = false;
    }
  }

  function cancelarEdicaoRegistro() {
    registroEditando = null;
    limparFormularioRegistro();

    document.getElementById('tituloCadastro').textContent = 'Nova ligação';
    document.getElementById('btnSalvarRegistro').textContent = 'SALVAR REGISTRO';
    document.getElementById('btnCancelarRegistro').classList.add('hidden');
    document.getElementById('avisoEdicaoRegistro').classList.add('hidden');

    if (perfilAtual.role !== 'Supervisor') {
      document.getElementById('loja').value = perfilAtual.store;
    }

    abrirAba('registros');
  }

  function abrirRegistros() {
    aplicarFiltros();
    abrirAba('registros');
  }

  function processoDoRegistro(x) {
    const resultado = normalizar(x.outcome);

    if (normalizar(x.purchased) === 'sim' ||
        resultado.includes('venda realizada')) {
      return 'Comprou';
    }

    if (resultado.includes('agendamento') ||
        resultado.includes('agendou') ||
        x.appointmentDate) {
      return 'Agendou';
    }

    if (resultado.includes('nao interessado') ||
        resultado.includes('nao tem interesse')) {
      return 'Não tem interesse';
    }

    if (resultado.includes('sem resposta')) {
      return 'Sem resposta';
    }

    if (resultado.includes('retornar')) {
      return 'Retornar contato';
    }

    return 'Outros';
  }

  function textoProcesso(x) {
    const processo = processoDoRegistro(x);

    if (processo === 'Agendou') return 'Agendou';
    if (processo === 'Comprou') return 'Comprou';
    if (processo === 'Não tem interesse') return 'Não tem interesse';

    return x.outcome || processo;
  }

  function prepararFiltros() {
    const vendedores = [...new Set(
      dados.records.map(x => String(x.seller || '').trim()).filter(Boolean)
    )].sort();

    const lojas = [...new Set(
      dados.records.map(x => String(x.store || '').trim()).filter(Boolean)
    )].sort();

    const vendedorAtual = document.getElementById('filtroVendedor').value;
    const lojaAtual = document.getElementById('filtroLoja').value;

    preencherSelect('filtroVendedor', vendedores, true, 'Todos os vendedores');
    preencherSelect('filtroLoja', lojas, true, 'Todas as lojas');

    if (vendedores.includes(vendedorAtual)) {
      document.getElementById('filtroVendedor').value = vendedorAtual;
    }

    if (lojas.includes(lojaAtual)) {
      document.getElementById('filtroLoja').value = lojaAtual;
    }
  }

  function aplicarFiltros() {
    if (!dados.records) return;

    const cliente = normalizar(document.getElementById('filtroCliente').value);
    const vendedor = document.getElementById('filtroVendedor').value;
    const processo = document.getElementById('filtroProcesso').value;
    const dataInicial = document.getElementById('filtroDataInicial').value;
    const dataFinal = document.getElementById('filtroDataFinal').value;
    const loja = document.getElementById('filtroLoja').value;

    if (dataInicial && dataFinal && dataInicial > dataFinal) {
      mensagem('msgRegistros', 'A data inicial não pode ser posterior à data final.');
      registrosFiltrados = [];
      renderizarRegistros();
      return;
    }

    mensagem('msgRegistros', '');

    registrosFiltrados = dados.records.filter(x => {
      const nome = normalizar(x.customer);
      const data = String(x.callDate || '').slice(0,10);
      const processoRegistro = processoDoRegistro(x);

      if (cliente && !nome.includes(cliente)) return false;
      if (vendedor && x.seller !== vendedor) return false;
      if (loja && x.store !== loja) return false;
      if (processo && processoRegistro !== processo) return false;
      if (dataInicial && (!data || data < dataInicial)) return false;
      if (dataFinal && (!data || data > dataFinal)) return false;

      return true;
    });

    renderizarRegistros();
  }

  function limparFiltros() {
    [
      'filtroCliente','filtroDataInicial','filtroDataFinal'
    ].forEach(id => document.getElementById(id).value = '');

    document.getElementById('filtroVendedor').value = '';
    document.getElementById('filtroProcesso').value = '';
    document.getElementById('filtroLoja').value = '';

    aplicarFiltros();
  }

  function formatarAgendamento(x) {
    const partes = [];

    if (x.appointmentDate) {
      partes.push(formatarData(x.appointmentDate));
    }

    if (x.appointmentTime) {
      partes.push(x.appointmentTime);
    }

    return partes.join(' ') || '—';
  }

  function formatarData(data) {
    if (!data) return '—';

    const partes = String(data).slice(0,10).split('-');

    if (partes.length !== 3) return data;

    return `${partes[2]}/${partes[1]}/${partes[0]}`;
  }

  function renderizarRegistros() {
    const tbody = document.getElementById('listaRegistros');

    document.getElementById('resultadoFiltro').textContent =
      registrosFiltrados.length + ' registro(s) encontrado(s).';

    if (!registrosFiltrados.length) {
      tbody.innerHTML =
        '<tr><td colspan="9">Nenhum registro encontrado.</td></tr>';
      return;
    }

    tbody.innerHTML = registrosFiltrados.map(x => `
      <tr>
        <td data-label="Data">${textoSeguro(formatarData(x.callDate))}</td>
        <td data-label="Loja">${textoSeguro(x.store)}</td>
        <td data-label="Vendedor">${textoSeguro(x.seller)}</td>
        <td data-label="Cliente">${textoSeguro(x.customer)}</td>
        <td data-label="Telefone">${textoSeguro(x.phone)}</td>
        <td data-label="Processo">${textoSeguro(textoProcesso(x))}</td>
        <td data-label="Agendamento">${textoSeguro(formatarAgendamento(x))}</td>
        <td data-label="Venda">${textoSeguro(moeda(x.saleValue))}</td>
        <td class="acoes" data-label="Ações">${x.canEdit === false ? '—' : `
          <button class="warning" onclick="editarRegistro('${textoSeguro(x.id)}')">Editar</button>
          <button class="danger" onclick="excluirRegistro('${textoSeguro(x.id)}')">Excluir</button>`}
        </td>
      </tr>
    `).join('');
  }

  function editarRegistro(id) {
    const x = dados.records.find(r => String(r.id) === String(id));

    if (!x) {
      alert('Registro não encontrado.');
      return;
    }

    registroEditando = x.id;

    document.getElementById('loja').value = x.store;
    document.getElementById('vendedor').value = x.seller;
    document.getElementById('cliente').value = x.customer;
    document.getElementById('telefone').value = x.phone;
    document.getElementById('dataLigacao').value = x.callDate || '';
    document.getElementById('horaLigacao').value = x.callTime || '';
    document.getElementById('processo').value = x.outcome || 'Sem resposta';
    document.getElementById('dataAgendamento').value = x.appointmentDate || '';
    document.getElementById('horaAgendamento').value = x.appointmentTime || '';
    document.getElementById('comprou').value = x.purchased || 'Não';
    document.getElementById('valorVenda').value = Number(x.saleValue || 0);
    document.getElementById('observacoes').value = x.notes || '';

    document.getElementById('tituloCadastro').textContent = 'Editar registro';
    document.getElementById('btnSalvarRegistro').textContent = 'SALVAR ALTERAÇÕES';
    document.getElementById('btnCancelarRegistro').classList.remove('hidden');
    document.getElementById('avisoEdicaoRegistro').classList.remove('hidden');

    abrirAba('cadastro');
  }

  async function excluirRegistro(id) {
    if (!confirm('Tem certeza que deseja excluir este registro?')) return;

    try {
      await api.excluirRegistro(id);
      await atualizarDados();
      alert('Registro excluído com sucesso.');
    } catch(e) {
      alert(e.message || 'Não foi possível excluir o registro.');
    }
  }

  // ==================================================
  // EXPORTAÇÃO DO PDF
  // ==================================================

  function exportarPDF() {
    if (!registrosFiltrados.length) {
      alert('Não há registros para exportar com os filtros selecionados.');
      return;
    }

    const janela = window.open('', '_blank');

    if (!janela) {
      alert('O navegador bloqueou a janela do PDF. Permita pop-ups e tente novamente.');
      return;
    }

    const dataGeracao = new Date().toLocaleString('pt-BR');

    const linhas = registrosFiltrados.map(x => `
      <tr>
        <td>${textoSeguro(formatarData(x.callDate))}</td>
        <td>${textoSeguro(x.store || '')}</td>
        <td>${textoSeguro(x.seller || '')}</td>
        <td>${textoSeguro(x.customer || '')}</td>
        <td>${textoSeguro(x.phone || '')}</td>
        <td>${textoSeguro(textoProcesso(x))}</td>
        <td>${textoSeguro(formatarAgendamento(x))}</td>
        <td>${textoSeguro(moeda(x.saleValue))}</td>
      </tr>
    `).join('');

    const html = `
      <!DOCTYPE html>
      <html lang="pt-BR">
      <head>
        <meta charset="UTF-8">
        <title>Relatório CONEXÃO ODRES 9</title>
        <style>
          @page {
            size: landscape;
            margin: 12mm;
          }

          body {
            font-family: Arial, sans-serif;
            color: #111827;
            margin: 0;
            padding: 10px;
          }

          h2 {
            text-align: center;
            margin: 0 0 6px;
            font-size: 20px;
          }

          .subtitulo {
            text-align: center;
            font-size: 11px;
            margin-bottom: 18px;
          }

          table {
            width: 100%;
            border-collapse: collapse;
            table-layout: auto;
            font-size: 10px;
          }

          th, td {
            border: 1px solid #64748b;
            padding: 7px 5px;
            text-align: left;
            overflow-wrap: anywhere;
          }

          th {
            background: #e2e8f0;
            font-weight: bold;
          }

          tr {
            page-break-inside: avoid;
          }

          .total {
            margin-top: 12px;
            font-size: 12px;
            font-weight: bold;
          }

          @media print {
            body { padding: 0; }
          }
        

    /* IDENTIDADE VISUAL INSPIRADA NO ODRESERP — somente apresentação */
    :root {
      --odres-bg: #161b33;
      --odres-surface: #1d2440;
      --odres-surface-2: #202846;
      --odres-border: #2c3555;
      --odres-text: #e8eaf6;
      --odres-muted: #929cbd;
      --odres-accent: #8b7cff;
      --odres-accent-2: #a193ff;
    }
    body, button, input, select, textarea {
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important;
      letter-spacing: -0.012em;
    }
    body { line-height: 1.48; }
    header {
      min-height: 54px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 18px;
      background: #171c35;
      border-bottom: 1px solid #2b3150;
    }
    header .logo-principal { width: 27px; height: 27px; object-fit: contain; border-radius: 8px; }
    header .cabecalho-texto { font-size: 10px; line-height: 1.25; color: #a6afd0; }
    header h2 { margin: 0 0 2px; font-size: 14px; font-weight: 750; letter-spacing: -.035em; color: #f3f4ff; }
    main { max-width: 1440px; margin: 18px auto; padding: 0 22px; }
    .box, .metric {
      border-radius: 10px;
      box-shadow: 0 5px 18px rgba(4,8,24,.12);
      transition: background .18s ease, border-color .18s ease;
    }
    h2, h3, h4 { letter-spacing: -.035em; font-weight: 750; }
    label { font-size: 12px; font-weight: 650; }
    button { border-radius: 7px; font-size: 12px; font-weight: 650; letter-spacing: -.01em; }
    input, select, textarea { border-radius: 7px; font-size: 13px; }
    .tabs { border-bottom: 1px solid var(--odres-border); padding-bottom: 8px; gap: 6px; }
    .tabs button { border-radius: 6px 6px 0 0; }
    .tabela-ranking th, th { font-size: 11px; font-weight: 700; letter-spacing: .015em; }
    .metric strong { letter-spacing: -.045em; font-weight: 800; }
    #btnTema { top: 10px; right: 14px; border-radius: 7px; }

    html[data-theme="dark"] body { background: var(--odres-bg); color: var(--odres-text); }
    html[data-theme="dark"] header { background: #171c35; border-color: #2b3150; }
    html[data-theme="dark"] main { color: var(--odres-text); }
    html[data-theme="dark"] .box,
    html[data-theme="dark"] .metric,
    html[data-theme="dark"] #login,
    html[data-theme="dark"] #redefinicao {
      background: var(--odres-surface);
      color: var(--odres-text);
      border: 1px solid var(--odres-border);
      box-shadow: 0 5px 18px rgba(4,8,24,.16);
    }
    html[data-theme="dark"] h1,
    html[data-theme="dark"] h2,
    html[data-theme="dark"] h3,
    html[data-theme="dark"] h4,
    html[data-theme="dark"] .metric strong,
    html[data-theme="dark"] .card-loja h4,
    html[data-theme="dark"] .card-loja strong { color: #edf0ff; }
    html[data-theme="dark"] p,
    html[data-theme="dark"] .info,
    html[data-theme="dark"] .login-subtitulo,
    html[data-theme="dark"] .card-loja p { color: var(--odres-muted); }
    html[data-theme="dark"] label,
    html[data-theme="dark"] td,
    html[data-theme="dark"] .resultado-filtro { color: #cbd1e8; }
    html[data-theme="dark"] input,
    html[data-theme="dark"] select,
    html[data-theme="dark"] textarea {
      background: #171e37;
      color: #edf0ff;
      border: 1px solid #394365;
    }
    html[data-theme="dark"] input:focus,
    html[data-theme="dark"] select:focus,
    html[data-theme="dark"] textarea:focus {
      border-color: var(--odres-accent);
      box-shadow: 0 0 0 3px rgba(139,124,255,.16);
    }
    html[data-theme="dark"] input::placeholder,
    html[data-theme="dark"] textarea::placeholder { color: #7884a8; }
    html[data-theme="dark"] th { background: #202846; color: #cbd1e8; }
    html[data-theme="dark"] th,
    html[data-theme="dark"] td,
    html[data-theme="dark"] .tabela-ranking th,
    html[data-theme="dark"] .tabela-ranking td { border-color: #303a5b; }
    html[data-theme="dark"] .filtros,
    html[data-theme="dark"] .card-loja { background: #19213a; border-color: #303a5b; }
    html[data-theme="dark"] .aviso { background: #382d24; border-color: #705536; color: #ffdfa8; }
    html[data-theme="dark"] .tabs button { background: transparent; color: #aab3d0; }
    html[data-theme="dark"] .tabs button.active,
    html[data-theme="dark"] .tabs button[aria-selected="true"] { color: #c0b7ff; border-bottom: 2px solid var(--odres-accent); }
    html[data-theme="dark"] button:not(.secondary):not(.danger):not(.warning):not(.success) {
      background: var(--odres-accent); color: #fff;
    }
    html[data-theme="dark"] button.secondary { background: #384361; color: #e4e8fb; }
    html[data-theme="dark"] .posicao-ranking { color: #a99cff; }
    html[data-theme="dark"] #btnTema { background: #252d4a; color: #f0edff; border-color: #414b70; }
    html[data-theme="dark"] .logo-sidebar { color: #eef0ff; }

    html[data-theme="light"] body { background: #f4f5fb; color: #202641; }
    html[data-theme="light"] header { background: #171c35; }
    html[data-theme="light"] .box,
    html[data-theme="light"] .metric,
    html[data-theme="light"] #login,
    html[data-theme="light"] #redefinicao { border: 1px solid #e1e4ef; }
    html[data-theme="light"] button:not(.secondary):not(.danger):not(.warning):not(.success) { background: #6556d9; }

    @media (max-width: 700px) {
      header { min-height: 50px; padding: 8px 12px; text-align: left; justify-content: flex-start; }
      header .logo-principal { width: 25px; height: 25px; }
      header h2 { font-size: 13px; }
      header .cabecalho-texto { font-size: 9px; padding-right: 92px; }
      main { margin: 12px auto; padding: 0 10px; }
      .box { border-radius: 10px; }
      #btnTema { top: 7px; right: 8px; min-height: 34px; padding: 7px 9px; font-size: 10px; }
    }

</style>
      </head>

      <body>
        <h2>CONEXÃO ODRES 9</h2>

        <div class="subtitulo">
          Relatório de registros comerciais<br>
          Gerado em: ${textoSeguro(dataGeracao)}
        </div>

        <table>
          <thead>
            <tr>
              <th>Data</th>
              <th>Loja</th>
              <th>Vendedor</th>
              <th>Cliente</th>
              <th>Telefone</th>
              <th>Processo</th>
              <th>Agendamento</th>
              <th>Venda</th>
            </tr>
          </thead>

          <tbody>
            ${linhas}
          </tbody>
        </table>

        <div class="total">
          Total de registros: ${registrosFiltrados.length}
        </div>
      </body>
      </html>
    `;

    janela.document.open();
    janela.document.write(html);
    janela.document.close();

    janela.onload = function() {
      janela.focus();
      janela.print();
    };

    // Garante a impressão mesmo quando o evento load já ocorreu.
    setTimeout(() => {
      try {
        janela.focus();
        janela.print();
      } catch(e) {}
    }, 700);
  }

  // ==================================================
  // MEU USUÁRIO
  // ==================================================

  function abrirMeuUsuario() {
    document.getElementById('meuNome').value = perfilAtual.seller || '';
    document.getElementById('meuLogin').value = perfilAtual.username || '';
    document.getElementById('meuCargo').value = perfilAtual.role || '';
    document.getElementById('minhaLoja').value = perfilAtual.store || '';
    document.getElementById('meuCpf').value = '';
    document.getElementById('minhaSenha').value = '';
    document.getElementById('minhaSenhaAtual').value = '';
    mensagem('msgMeuUsuario', '');
    abrirAba('meuUsuario');
  }

  async function salvarMeuUsuario() {
    const data = {
      sellerName: document.getElementById('meuNome').value.trim(),
      username: document.getElementById('meuLogin').value.trim(),
      cpf: document.getElementById('meuCpf').value.trim(),
      password: document.getElementById('minhaSenha').value,
      currentPassword: document.getElementById('minhaSenhaAtual').value
    };

    try {
      const r = await api.atualizarMeuUsuario(data);

      perfilAtual = r.profile;

      document.getElementById('identificacaoUsuario').textContent =
        perfilAtual.username + ' | ' + perfilAtual.role +
        (perfilAtual.store ? ' | ' + perfilAtual.store : '');

      document.getElementById('minhaSenha').value = '';
      document.getElementById('minhaSenhaAtual').value = '';
      document.getElementById('meuCpf').value = '';

      mensagem('msgMeuUsuario', r.message || 'Dados atualizados!', true);

      await atualizarDados();

    } catch(e) {
      mensagem('msgMeuUsuario', e.message || 'Erro ao atualizar seus dados.');
    }
  }

  // ==================================================
  // USUÁRIOS
  // ==================================================

  async function abrirUsuarios() {
    if (!['Supervisor','Gerente'].includes(perfilAtual.role)) {
      alert('Você não tem permissão para acessar esta área.');
      return;
    }

    document.getElementById('permissaoUsuarios').textContent =
      perfilAtual.role === 'Supervisor'
        ? 'Você pode cadastrar, promover e editar Supervisores, Gerentes e Vendedores.'
        : 'Você pode cadastrar e editar somente Vendedores da sua loja.';

    const gerente = perfilAtual.role === 'Gerente';

    document.getElementById('novoCargoCampo').classList.toggle('hidden', gerente);
    document.getElementById('infoCargoGerente').classList.toggle('hidden', !gerente);

    if (gerente) {
      document.getElementById('novaLoja').value = perfilAtual.store;
      document.getElementById('novaLoja').disabled = true;
    } else {
      document.getElementById('novaLoja').disabled = false;
    }

    mensagem('msgUsuario', '');
    cancelarEdicaoUsuario();
    abrirAba('usuarios');

    await carregarUsuarios();
  }

  async function carregarUsuarios() {
    try {
      const r = await api.listarUsuarios();
      usuariosCarregados = r.users || [];
      renderizarUsuarios();
    } catch(e) {
      mensagem('msgUsuario', e.message || 'Erro ao carregar usuários.');
    }
  }

  function rotuloStatus(status) {
    return { ativo: 'Ativo', pendente: 'Pendente', inativo: 'Inativo' }[status] || status;
  }

  async function aprovarUsuario(username) {
    try {
      await api.atualizarUsuario(username, { active: true });
      await carregarUsuarios();
    } catch(e) {
      mensagem('msgUsuario', e.message || 'Erro ao aprovar usuário.');
    }
  }

  function renderizarUsuarios() {
    const tbody = document.getElementById('listaUsuarios');

    if (!usuariosCarregados.length) {
      tbody.innerHTML = '<tr><td colspan="6">Nenhum usuário encontrado.</td></tr>';
      return;
    }

    tbody.innerHTML = usuariosCarregados.map(u => `
      <tr>
        <td data-label="Nome">${textoSeguro(u.sellerName)}</td>
        <td data-label="Login">${textoSeguro(u.username)}</td>
        <td data-label="Cargo">${textoSeguro(u.role)}</td>
        <td data-label="Loja">${textoSeguro(u.store)}</td>
        <td data-label="Status"><span class="selo-status ${textoSeguro(u.status)}">${textoSeguro(rotuloStatus(u.status))}</span></td>
        <td data-label="Ações">
          ${u.status === 'pendente' ? `<button class="success"
            onclick="aprovarUsuario('${textoSeguro(u.username)}')">
            APROVAR
          </button>` : ''}
          <button class="warning"
            onclick="editarUsuario('${textoSeguro(u.username)}')">
            EDITAR
          </button>
        </td>
      </tr>
    `).join('');
  }

  async function cadastrarUsuario() {
    const gerente = perfilAtual.role === 'Gerente';

    const data = {
      sellerName: document.getElementById('novoNome').value.trim(),
      username: document.getElementById('novoLogin').value.trim(),
      cpf: document.getElementById('novoCpf').value.trim(),
      password: document.getElementById('novaSenha').value,
      role: gerente ? 'Vendedor' : document.getElementById('novoCargo').value,
      store: gerente ? perfilAtual.store : document.getElementById('novaLoja').value
    };

    try {
      const r = await api.criarUsuario(data);

      mensagem('msgUsuario', r.message || 'Usuário cadastrado!', true);

      [
        'novoNome','novoLogin','novoCpf','novaSenha'
      ].forEach(id => document.getElementById(id).value = '');

      await carregarUsuarios();

    } catch(e) {
      mensagem('msgUsuario', e.message || 'Erro ao cadastrar usuário.');
    }
  }

  function editarUsuario(username) {
    const u = usuariosCarregados.find(x => x.username === username);

    if (!u) {
      alert('Usuário não encontrado.');
      return;
    }

    if (perfilAtual.role === 'Gerente' && u.role !== 'Vendedor') {
      alert('Gerentes só podem editar Vendedores.');
      return;
    }

    document.getElementById('loginOriginal').value = u.username;
    document.getElementById('editarNome').value = u.sellerName || '';
    document.getElementById('editarLogin').value = u.username || '';
    document.getElementById('editarLoja').value = u.store || '';
    document.getElementById('editarCpf').value = '';
    document.getElementById('editarSenha').value = '';

    const gerente = perfilAtual.role === 'Gerente';

    document.getElementById('editarCargoCampo').classList.toggle('hidden', gerente);
    document.getElementById('editarCargoFixoCampo').classList.toggle('hidden', !gerente);
    document.getElementById('editarStatusCampo').classList.toggle('hidden', gerente);

    if (!gerente) {
      document.getElementById('editarCargo').value = u.role;
      document.getElementById('editarStatus').value = u.status === 'pendente' ? 'pendente' : String(u.active);
      document.getElementById('editarLoja').disabled = false;
    } else {
      document.getElementById('editarLoja').disabled = false;
      document.getElementById('editarLoja').value = perfilAtual.store;
    }

    document.getElementById('infoEditarUsuario').textContent = gerente
      ? 'Você pode alterar os dados, a loja e manter o cargo de Vendedor. O status não pode ser alterado.'
      : 'Você pode alterar os dados, o cargo, a loja e o status do usuário.';

    mensagem('msgEditarUsuario', '');
    document.getElementById('formEditarUsuario').classList.remove('hidden');
    document.getElementById('formEditarUsuario').scrollIntoView({behavior:'smooth'});
  }

  function cancelarEdicaoUsuario() {
    document.getElementById('formEditarUsuario').classList.add('hidden');

    [
      'loginOriginal','editarNome','editarLogin',
      'editarCpf','editarSenha'
    ].forEach(id => document.getElementById(id).value = '');

    mensagem('msgEditarUsuario', '');
  }

  async function salvarEdicaoUsuario() {
    const gerente = perfilAtual.role === 'Gerente';

    const data = {
      sellerName: document.getElementById('editarNome').value.trim(),
      username: document.getElementById('editarLogin').value.trim(),
      cpf: document.getElementById('editarCpf').value.trim(),
      password: document.getElementById('editarSenha').value,
      role: gerente ? 'Vendedor' : document.getElementById('editarCargo').value,
      store: document.getElementById('editarLoja').value,
      // 'pendente' não é enviado: o status só muda quando o usuário escolhe Ativo/Inativo.
      active: gerente || document.getElementById('editarStatus').value === 'pendente'
        ? undefined
        : document.getElementById('editarStatus').value === 'true'
    };

    const original = document.getElementById('loginOriginal').value;

    try {
      const r = await api.atualizarUsuario(original, data);

      mensagem('msgEditarUsuario', r.message || 'Usuário atualizado!', true);

      await carregarUsuarios();

      setTimeout(cancelarEdicaoUsuario, 900);

    } catch(e) {
      mensagem('msgEditarUsuario', e.message || 'Erro ao editar usuário.');
    }
  }


  // ==================================================
  // MODO APLICATIVO (CELULAR) — navegação, barra superior, menu inferior
  // ==================================================
  (function iniciarModoApp() {
    const raiz = document.documentElement;
    const $ = id => document.getElementById(id);
    const TITULOS = {
      painel: 'Início', cadastro: 'Nova ligação', registros: 'Registros',
      meuUsuario: 'Meu perfil', usuarios: 'Usuários'
    };
    let abaAtual = 'painel';

    function sincronizar(nome) {
      abaAtual = nome || abaAtual;
      let titulo = TITULOS[abaAtual] || '';
      if (abaAtual === 'cadastro') titulo = ($('tituloCadastro') || {}).textContent || titulo;
      $('mTitulo').textContent = titulo;
      const p = perfilAtual || {};
      $('mSub').textContent = p.store || p.role || '';
      document.querySelectorAll('#mNav [data-aba]').forEach(b => {
        b.classList.toggle('ativo', b.dataset.aba === abaAtual && !b.classList.contains('m-fab'));
      });
    }

    // Embrulha abrirAba sem alterar a lógica original
    const abrirAbaOriginal = window.abrirAba;
    window.abrirAba = function(nome) {
      abrirAbaOriginal.apply(this, arguments);
      sincronizar(nome);
      try { window.scrollTo(0, 0); } catch (e) {}
      mFecharSheet();
    };

    // Classe "logado" no <html> conforme a tela do app esteja visível
    const app = $('app');
    function marcarLogado() {
      const logado = !app.classList.contains('hidden');
      raiz.classList.toggle('logado', logado);
      if (logado) {
        const logo = document.querySelector('header .logo-principal');
        if (logo && !$('mLogo').getAttribute('src')) $('mLogo').src = logo.src;
        sincronizar();
      }
    }
    new MutationObserver(marcarLogado).observe(app, {attributes: true, attributeFilter: ['class']});
    marcarLogado();

    // Cor da barra de status acompanha o tema
    function corTema() {
      const escuro = raiz.getAttribute('data-theme') === 'dark';
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', escuro ? '#12162b' : '#f3f4fa');
    }
    new MutationObserver(corTema).observe(raiz, {attributes: true, attributeFilter: ['data-theme']});
    corTema();

    // Barra de ações dos registros: botão Filtros + Limpar + PDF viram "chips"
    const reg = $('registros');
    if (reg && !reg.querySelector('.m-barra-acoes')) {
      const filtros = reg.querySelector('.filtros');
      const barra = document.createElement('div');
      barra.className = 'm-barra-acoes';
      const btnFiltro = document.createElement('button');
      btnFiltro.type = 'button';
      btnFiltro.className = 'm-chip-filtro';
      btnFiltro.textContent = 'Mais filtros';
      btnFiltro.onclick = function() {
        const aberto = reg.classList.toggle('filtros-abertos');
        btnFiltro.textContent = aberto ? 'Menos filtros' : 'Mais filtros';
      };
      barra.appendChild(btnFiltro);
      [...reg.children].filter(el => el.tagName === 'BUTTON').forEach(b => barra.appendChild(b));
      filtros.insertAdjacentElement('afterend', barra);
    }

    // Telefone dos registros vira link para ligar (toque para discar)
    const lista = $('listaRegistros');
    if (lista) {
      let trabalhando = false;
      new MutationObserver(() => {
        if (trabalhando) return;
        trabalhando = true;
        lista.querySelectorAll('td[data-label="Telefone"]').forEach(td => {
          if (td.querySelector('a')) return;
          const texto = td.textContent.trim();
          const digitos = texto.replace(/[^\d+]/g, '');
          if (digitos.length < 8) return;
          const a = document.createElement('a');
          a.href = 'tel:' + digitos;
          a.textContent = '📞 ' + texto;
          td.textContent = '';
          td.appendChild(a);
        });
        trabalhando = false;
      }).observe(lista, {childList: true});
    }

    // Rankings: rotula cada célula (para virar cartão no celular)
    function rotularRanking(alvo) {
      alvo.querySelectorAll('table.tabela-ranking').forEach(t => {
        const cab = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
        const comLoja = cab.length >= 7;
        t.querySelectorAll('tbody tr').forEach(tr => {
          [...tr.children].forEach((td, i) => {
            if (td.dataset.k) return;
            td.dataset.label = cab[i] || '';
            td.dataset.k = i === 0 ? 'pos' : i === 1 ? 'nome' : (comLoja && i === 2) ? 'loja' : 'met';
          });
        });
      });
    }
    ['rankingLojas', 'ranking'].forEach(id => {
      const el = $(id);
      if (!el) return;
      new MutationObserver(() => rotularRanking(el)).observe(el, {childList: true});
      rotularRanking(el);
    });

    // Folha "Mais"
    window.mAbrirSheet = function() {
      const p = perfilAtual || {};
      const nome = p.seller || p.username || 'Usuário';
      $('mAvatar').textContent = nome.trim().charAt(0).toUpperCase() || '?';
      $('mSheetNome').textContent = nome;
      $('mSheetInfo').textContent = [p.role, p.store].filter(Boolean).join(' • ');
      $('mLinhaUsuarios').classList.toggle('oculto', $('btnUsuarios').classList.contains('hidden'));
      $('mSheet').classList.add('aberta');
      $('mSheet').setAttribute('aria-hidden', 'false');
    };
    window.mFecharSheet = function() {
      $('mSheet').classList.remove('aberta');
      $('mSheet').setAttribute('aria-hidden', 'true');
    };

    // Botão de atualizar
    window.mAtualizar = async function() {
      const b = $('mBtnAtualizar');
      b.classList.add('girando');
      try { await atualizarDados(); } catch (e) {}
      setTimeout(() => b.classList.remove('girando'), 400);
    };

    // Aviso de conexão
    function rede() { raiz.classList.toggle('offline', !navigator.onLine); }
    window.addEventListener('online', rede);
    window.addEventListener('offline', rede);
    rede();
  })();

  // ==================================================
  // CADASTRO DE CONTA, ABAS DE ACESSO E MÁSCARAS
  // ==================================================

  function mostrarAuth(aba) {
    const entrar = aba !== 'cadastro';
    document.getElementById('authEntrar').classList.toggle('hidden', !entrar);
    document.getElementById('authCadastro').classList.toggle('hidden', entrar);
    [['tabEntrar', entrar], ['tabCadastro', !entrar]].forEach(([id, ativo]) => {
      const botao = document.getElementById(id);
      botao.classList.toggle('ativo', ativo);
      botao.setAttribute('aria-selected', String(ativo));
    });
    mensagem('erroLogin', '');
    mensagem('msgCadastroConta', '');
    if (entrar) ocultarRedefinicao();
  }

  // Nível de 0 a 4: tamanho, letras maiúsculas+minúsculas, números e símbolos.
  function forcaDaSenha(senha) {
    if (!senha) return 0;
    let pontos = 0;
    if (senha.length >= 8) pontos++;
    if (/[a-z]/.test(senha) && /[A-Z]/.test(senha)) pontos++;
    if (/\d/.test(senha) && /[A-Za-z]/.test(senha)) pontos++;
    if (/[^A-Za-z0-9]/.test(senha) || senha.length >= 12) pontos++;
    return Math.max(1, pontos);
  }

  function atualizarForcaSenha(senha) {
    document.getElementById('forcaSenha').dataset.nivel = String(forcaDaSenha(senha));
  }

  async function cadastrarConta() {
    const botao = document.getElementById('btnCadastrarConta');
    const dadosConta = {
      sellerName: document.getElementById('cadNome').value.trim(),
      username: document.getElementById('cadLogin').value.trim(),
      cpf: document.getElementById('cadCpf').value.trim(),
      store: document.getElementById('cadLoja').value,
      password: document.getElementById('cadSenha').value
    };
    const confirmar = document.getElementById('cadConfirmar').value;

    if (!dadosConta.sellerName || !dadosConta.username || !dadosConta.cpf || !dadosConta.store || !dadosConta.password) {
      mensagem('msgCadastroConta', 'Preencha todos os campos.');
      return;
    }
    if (dadosConta.password !== confirmar) {
      mensagem('msgCadastroConta', 'As senhas não conferem.');
      return;
    }

    botao.disabled = true;
    mensagem('msgCadastroConta', '');
    try {
      const r = await api.cadastrar(dadosConta);
      ['cadNome', 'cadCpf', 'cadSenha', 'cadConfirmar'].forEach(id => document.getElementById(id).value = '');
      atualizarForcaSenha('');
      const login = dadosConta.username;
      mostrarAuth('entrar');
      document.getElementById('username').value = login;
      mensagem('erroLogin', r.message || 'Cadastro enviado! Aguarde a aprovação.', true);
      document.getElementById('cadLogin').value = '';
    } catch(e) {
      mensagem('msgCadastroConta', e.message || 'Não foi possível criar a conta.');
    } finally {
      botao.disabled = false;
    }
  }

  function mascararCpf(campo) {
    const d = campo.value.replace(/\D/g, '').slice(0, 11);
    campo.value = d
      .replace(/^(\d{3})(\d)/, '$1.$2')
      .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/\.(\d{3})(\d)/, '.$1-$2');
  }

  ['cadCpf', 'resetCpf', 'meuCpf', 'novoCpf', 'editarCpf'].forEach(id => {
    const campo = document.getElementById(id);
    if (campo) campo.addEventListener('input', () => mascararCpf(campo));
  });

  // Inicialização: lojas para o cadastro, data padrão e retomada da sessão.
  document.getElementById('dataLigacao').value = dataHoje();
  api.lojas().then(r => definirLojas(r.stores)).catch(() => {});
  restaurarSessao();
