/* Cliente da API REST. A sessão viaja em um cookie HttpOnly: o JavaScript nunca enxerga o token. */
const api = (() => {
  let aoExpirarSessao = null;

  async function requisitar(metodo, url, corpo) {
    const opcoes = { method: metodo, credentials: 'same-origin', headers: {} };
    if (metodo !== 'GET') {
      opcoes.headers['Content-Type'] = 'application/json';
      opcoes.body = JSON.stringify(corpo ?? {});
    }

    let resposta;
    try {
      resposta = await fetch(url, opcoes);
    } catch (e) {
      throw Object.assign(new Error('Sem conexão com o servidor. Verifique sua internet.'), { status: 0 });
    }

    let dados = {};
    try { dados = await resposta.json(); } catch (e) { /* resposta sem corpo */ }

    if (!resposta.ok) {
      const erro = Object.assign(new Error(dados.message || 'Erro inesperado. Tente novamente.'), {
        status: resposta.status,
        code: dados.code
      });
      if (resposta.status === 401 && url !== '/api/auth/login' && aoExpirarSessao) aoExpirarSessao(erro);
      throw erro;
    }
    return dados;
  }

  const id = encodeURIComponent;

  return {
    aoExpirarSessao(fn) { aoExpirarSessao = fn; },

    // Autenticação
    lojas: () => requisitar('GET', '/api/stores'),
    entrar: (username, password) => requisitar('POST', '/api/auth/login', { username, password }),
    sair: () => requisitar('POST', '/api/auth/logout'),
    cadastrar: (dados) => requisitar('POST', '/api/auth/register', dados),
    redefinirSenha: (dados) => requisitar('POST', '/api/auth/reset-password', dados),

    // Dados
    eu: () => requisitar('GET', '/api/me'),
    dados: () => requisitar('GET', '/api/data'),
    atualizarMeuUsuario: (dados) => requisitar('PATCH', '/api/me', dados),

    // Registros
    criarRegistro: (registro) => requisitar('POST', '/api/records', registro),
    atualizarRegistro: (idRegistro, registro) => requisitar('PUT', '/api/records/' + id(idRegistro), registro),
    excluirRegistro: (idRegistro) => requisitar('DELETE', '/api/records/' + id(idRegistro)),

    // Usuários
    listarUsuarios: () => requisitar('GET', '/api/users'),
    criarUsuario: (dados) => requisitar('POST', '/api/users', dados),
    atualizarUsuario: (login, dados) => requisitar('PATCH', '/api/users/' + id(login), dados)
  };
})();
