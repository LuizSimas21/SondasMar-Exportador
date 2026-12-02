(function () {
    'use strict';

    const basePendencias = 'https://sondasmar.ep.petrobras.com.br/SondasMar/pendencias/';
    const paginaLista = new URL('listaPendencias', basePendencias);
    if (location.origin !== paginaLista.origin || location.pathname.replace(/\/$/, '') !== paginaLista.pathname) {
        alert('Abra a lista de Pendências do SondasMar e clique no favorito novamente.');
        return;
    }
    const painelAberto = document.getElementById('sondasmar-exportador');
    if (painelAberto) {
        painelAberto.shadowRoot.querySelector('button').focus();
        return;
    }

    const tamanhoLote = 36;
    const filtrosDisponiveis = [
        ['Status', 'descStatusPendencia'],
        ['Criticidade', 'criticidadePendencia'],
        ['Tipo Inspeção', 'tipoInsp'],
        ['Área Inspeção', 'areaInsp'],
        ['Subárea Inspeção', 'subAreaInsp'],
        ['Vencendo?', 'dataLimitePendencia_vencendo', true],
        ['Vencida?', 'dataLimitePendencia_vencida', true]
    ];
    const colunas = [
        { nome: 'Pendência', largura: 14 },
        { nome: 'Sigla Sonda', largura: 15 },
        { nome: 'Nome Sonda', largura: 28 },
        { nome: 'Data Criação', largura: 17, data: true },
        { nome: 'Criticidade', largura: 15 },
        { nome: 'Data Limite', largura: 17, data: true },
        { nome: 'Status', largura: 26 },
        { nome: 'Tipo Inspeção', largura: 28 },
        { nome: 'Área Inspeção', largura: 28 },
        { nome: 'Descrição Resumida', largura: 55, textoLongo: true },
        { nome: 'Descrição Detalhada', largura: 65, textoLongo: true },
        { nome: 'Histórico', largura: 65, textoLongo: true },
        { nome: 'Data Encerramento', largura: 21, data: true },
        { nome: 'Comentário RS', largura: 48, textoLongo: true },
        { nome: 'Link da Pendência', largura: 24 }
    ];
    const colunasNativas = colunas.slice(0, -2);

    function obterCodigo(valor) {
        const codigo = typeof valor === 'number' || typeof valor === 'string' ? String(valor) : '';
        if (!/^[1-9]\d*$/.test(codigo)) {
            throw new Error('O SondasMar retornou um código de pendência inválido.');
        }
        return codigo;
    }

    function lerExportacao(resposta, codigos) {
        if (!Array.isArray(resposta?.linhas?.[0])) {
            throw new Error('A resposta do Excel do SondasMar veio sem o cabeçalho esperado.');
        }

        const [cabecalho, ...linhas] = resposta.linhas;
        const titulos = cabecalho.map(celula => celula?.value);
        const indices = colunasNativas.map(({ nome }) => {
            const indice = titulos.indexOf(nome);
            if (indice < 0 || indice !== titulos.lastIndexOf(nome)) {
                throw new Error(`A coluna “${nome}” está ausente ou repetida na resposta do SondasMar.`);
            }
            return indice;
        });

        const esperados = new Set(codigos.map(obterCodigo));
        const registros = new Map();
        for (const linha of linhas) {
            if (!Array.isArray(linha) || linha.length !== titulos.length) {
                throw new Error('O SondasMar retornou uma linha com quantidade inesperada de células.');
            }

            const valores = indices.map(indice => {
                const celula = linha[indice];
                if (!celula || !Object.hasOwn(celula, 'value')) {
                    throw new Error('O SondasMar retornou uma célula sem valor definido.');
                }
                return celula.value;
            });
            const codigo = obterCodigo(valores[0]);
            if (!esperados.has(codigo)) {
                throw new Error(`O SondasMar retornou a pendência ${codigo} fora da consulta.`);
            }

            const anterior = registros.get(codigo);
            if (anterior && !anterior.every((valor, indice) => valor === valores[indice])) {
                throw new Error(`A pendência ${codigo} apareceu com dados diferentes na mesma consulta.`);
            }
            registros.set(codigo, valores);
        }

        if (registros.size !== esperados.size) {
            throw new Error(`O SondasMar retornou ${registros.size} de ${esperados.size} pendências do lote.`);
        }
        return Array.from(esperados, codigo => registros.get(codigo));
    }

    async function consultarJson(url, signal) {
        const resposta = await fetch(url, {
            credentials: 'same-origin',
            mode: 'same-origin',
            headers: { Accept: 'application/json' },
            signal
        });
        if (resposta.redirected || resposta.status === 401 || resposta.status === 403) {
            throw new Error('O SondasMar não autorizou a consulta. Confira se sua sessão está ativa.');
        }
        if (!resposta.ok) {
            throw new Error(`O SondasMar retornou HTTP ${resposta.status}.`);
        }
        if (!resposta.headers.get('Content-Type')?.includes('application/json')) {
            throw new Error('O SondasMar retornou uma página em vez dos dados da consulta.');
        }
        return resposta.json();
    }

    async function consultarPendencias(encontrados, signal, progresso) {
        const porSonda = new Map();
        for (const { codigo, sonda } of encontrados) {
            if (!porSonda.has(sonda)) porSonda.set(sonda, []);
            porSonda.get(sonda).push(codigo);
        }
        const registros = new Map();
        for (const codigos of porSonda.values()) {
            for (let inicio = 0; inicio < codigos.length; inicio += tamanhoLote) {
                const lote = codigos.slice(inicio, inicio + tamanhoLote);
                const url = new URL('buscaDadosExcel', basePendencias);
                lote.forEach(codigo => url.searchParams.append('id', codigo));
                for (const linha of lerExportacao(await consultarJson(url, signal), lote)) {
                    registros.set(obterCodigo(linha[0]), linha);
                }
                progresso(registros.size, encontrados.length);
            }
        }
        return encontrados.map(({ codigo }) => registros.get(codigo));
    }

    async function consultarLista(signal) {
        const url = new URL('buscaDadosListaPendencias?Unidade=0&Tipo=0', basePendencias);
        const lista = await consultarJson(url, signal);
        if (!Array.isArray(lista)) {
            throw new Error('O SondasMar retornou a lista de pendências em um formato inesperado.');
        }
        const registros = new Map();
        const sondas = new Map();
        for (const item of lista) {
            if (!item || !Object.hasOwn(item, 'codSonda')) {
                throw new Error('A lista do SondasMar veio sem o campo que identifica a sonda.');
            }
            if (item.codSonda == null || String(item.codSonda) === '0') {
                continue;
            }

            const codigo = obterCodigo(item.id);
            const sonda = obterCodigo(item.codSonda);
            const sigla = String(item.siglaSonda ?? '').trim();
            const nome = String(item.nomeSonda ?? '').trim();
            if (!sigla && !nome) {
                throw new Error(`A pendência ${codigo} veio sem a sigla e o nome da sonda.`);
            }
            const filtros = filtrosDisponiveis.map(([, campo]) => String(item[campo] ?? '').trim());
            const anterior = registros.get(codigo);
            if (anterior && (anterior.sonda !== sonda || anterior.sigla !== sigla ||
                !anterior.filtros.every((valor, indice) => valor === filtros[indice]))) {
                throw new Error(`A pendência ${codigo} apareceu com dados diferentes na lista.`);
            }
            registros.set(codigo, { codigo, sonda, sigla, filtros });
            if (!sondas.has(sonda)) {
                sondas.set(sonda, { codigo: sonda, sigla, nome });
            }
        }
        return { registros: [...registros.values()], sondas: [...sondas.values()] };
    }

    function valorExcel(valor, coluna, codigo) {
        if (valor == null || valor === '') {
            return null;
        }
        if (coluna.data) {
            const partes = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(valor);
            if (partes) {
                const [, dia, mes, ano] = partes.map(Number);
                const data = new Date(Date.UTC(ano, mes - 1, dia));
                if (data.getUTCDate() === dia && data.getUTCMonth() === mes - 1 && data.getUTCFullYear() === ano) {
                    return data;
                }
            }
            throw new Error(`Data inválida na coluna “${coluna.nome}” da pendência ${codigo}.`);
        }
        if (typeof valor === 'string') {
            const texto = valor.replace(/\r\n?/g, '\n');
            if (texto.length > 32767) {
                throw new Error(`A coluna “${coluna.nome}” da pendência ${codigo} excede o limite de texto do Excel.`);
            }
            return texto;
        }
        if (typeof valor === 'number' || typeof valor === 'boolean') {
            return valor;
        }
        throw new Error(`Valor inesperado na coluna “${coluna.nome}” da pendência ${codigo}.`);
    }

    function criarLivro(ExcelJS, { registros, encontrados, sondas, filtros, momento }) {
        const livro = new ExcelJS.Workbook();
        livro.calcProperties.fullCalcOnLoad = true;
        const resumo = livro.addWorksheet('Resumo');
        const pendencias = livro.addWorksheet('Pendências', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
        pendencias.columns = colunas.map(({ nome, largura, data, textoLongo }) => ({
            header: nome,
            width: largura,
            style: {
                alignment: { vertical: 'top', wrapText: Boolean(textoLongo) },
                ...(data ? { numFmt: 'dd/mm/yyyy' } : {})
            }
        }));
        pendencias.getRow(1).font = { bold: true };

        const hoje = diaDaExportacao(momento);
        const emTrintaDias = new Date(hoje);
        emTrintaDias.setUTCDate(hoje.getUTCDate() + 30);
        const contagens = new Map(sondas.map(({ codigo }) => [codigo, 0]));
        const porCodigo = new Map(encontrados.map(item => [item.codigo, item]));
        for (const valores of registros) {
            const codigo = obterCodigo(valores[0]);
            const item = porCodigo.get(codigo);
            if (!item || item.sigla !== String(valores[1] ?? '').trim()) {
                throw new Error(`A sonda da pendência ${codigo} diverge da lista consultada.`);
            }
            contagens.set(item.sonda, contagens.get(item.sonda) + 1);
            const link = { text: 'Abrir pendência', hyperlink: `${basePendencias}editaPendencia/${codigo}` };
            const campos = colunasNativas.map((coluna, indice) => valorExcel(valores[indice], coluna, codigo));
            const linha = pendencias.addRow([...campos, null, link]);
            aplicarRegraDeStatus(linha, hoje, emTrintaDias);
            linha.getCell(colunas.length).font = { underline: true, color: { argb: 'FF0563C1' } };
        }
        pendencias.autoFilter = {
            from: { row: 1, column: 1 },
            to: { row: pendencias.rowCount, column: colunas.length }
        };

        const dataHora = new Intl.DateTimeFormat('pt-BR', {
            dateStyle: 'short', timeStyle: 'medium', timeZone: 'America/Sao_Paulo'
        }).format(momento);
        resumo.columns = [{ width: 28 }, { width: 44 }, { width: 18 }];
        resumo.addRows([['Exportação', dataHora], ...filtros, []]);
        resumo.addRow(['Sigla Sonda', 'Nome Sonda', 'Quantidade']).font = { bold: true };
        for (const { codigo, sigla, nome } of sondas) {
            resumo.addRow([sigla, nome, contagens.get(codigo)]);
        }
        resumo.addRow(['Total geral', null, registros.length]).font = { bold: true };
        return livro;
    }

    function aplicarRegraDeStatus(linha, hoje, emTrintaDias) {
        const status = linha.getCell('G');
        if (typeof status.value !== 'string' || status.value.trim().toLowerCase() !== 'em curso') {
            return;
        }
        const { address: referencia, value: dataLimite } = linha.getCell('F');
        let resultado = 'Em Curso';
        if (dataLimite instanceof Date) {
            if (dataLimite <= hoje) {
                resultado = 'Vencida';
            } else if (dataLimite <= emTrintaDias) {
                resultado = 'Vencendo em 30 dias';
            }
        }
        status.value = {
            formula: `IF(ISNUMBER(${referencia}),IF(${referencia}<=TODAY(),"Vencida",IF(${referencia}<=TODAY()+30,"Vencendo em 30 dias","Em Curso")),"Em Curso")`,
            result: resultado
        };
    }

    let bibliotecaExcel;
    function carregarExcel() {
        if (bibliotecaExcel) {
            return Promise.resolve(bibliotecaExcel);
        }
        const url = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
        function preparar(script) {
            script.integrity = 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz';
            script.crossOrigin = 'anonymous';
            script.referrerPolicy = 'no-referrer';
        }
        return new Promise((resolve, reject) => {
            const falhar = () => {
                clearTimeout(prazo);
                reject(new Error('O Edge não conseguiu carregar a biblioteca de geração do Excel.'));
            };
            const prazo = setTimeout(falhar, 20000);
            const carregar = excel => {
                if (typeof excel?.Workbook !== 'function') {
                    falhar();
                    return;
                }
                clearTimeout(prazo);
                bibliotecaExcel = excel;
                resolve(excel);
            };
            if (typeof window.requirejs?.config === 'function' && window.define?.amd) {
                const importar = window.requirejs.config({
                    context: 'sondasmar-exportador-' + Date.now(),
                    waitSeconds: 20,
                    paths: { exceljs: url.slice(0, -3) },
                    onNodeCreated: preparar
                });
                importar(['exceljs'], carregar, falhar);
                return;
            }
            const script = document.createElement('script');
            preparar(script);
            script.src = url;
            script.addEventListener('load', () => carregar(window.ExcelJS), { once: true });
            script.addEventListener('error', falhar, { once: true });
            document.head.append(script);
        });
    }

    function diaDaExportacao(momento) {
        const data = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).formatToParts(momento);
        const { year, month, day } = Object.fromEntries(data.map(({ type, value }) => [type, value]));
        return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    }

    function baixar(buffer, momento, sondas) {
        const dataArquivo = diaDaExportacao(momento).toISOString().slice(0, 10);
        const selecaoArquivo = sondas.length === 1
            ? (sondas[0].sigla || sondas[0].nome).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
            : sondas.length + '-sondas';
        const tipo = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        const url = URL.createObjectURL(new Blob([buffer], { type: tipo }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `SondasMar-Exportacao_${selecaoArquivo}_${dataArquivo}.xlsx`;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    const hospedeiro = document.createElement('div');
    hospedeiro.id = 'sondasmar-exportador';
    const raiz = hospedeiro.attachShadow({ mode: 'open' });
    raiz.innerHTML = `
        <style>
            dialog { box-sizing:border-box; width:min(720px, calc(100vw - 32px)); max-height:90vh;
                padding:22px; border:1px solid #c4d4cb; border-radius:12px; color:#14291f;
                background:#fff; font:14px/1.4 system-ui,sans-serif; }
            dialog::backdrop { background:#11271bb0; }
            h2 { margin:0 0 14px; font-size:22px; }
            fieldset { border:0; padding:0; margin:0; min-width:0; }
            select, input[type=search] { box-sizing:border-box; width:100%; padding:6px;
                border:1px solid #9faea7; border-radius:4px; font:inherit; color:inherit; background:#fff; }
            #opcoes { display:grid; grid-template-columns:repeat(auto-fit,minmax(155px,1fr)); gap:8px; margin-bottom:14px; }
            #sondas { max-height:220px; overflow:auto; margin-top:8px; padding:6px; border:1px solid #c4d4cb; border-radius:4px; }
            #sondas label { display:block; padding:4px; }
            #sondas label[hidden] { display:none; }
            footer { display:flex; justify-content:flex-end; gap:8px; }
            button { font:inherit; padding:7px 12px; border:1px solid #146941; border-radius:5px;
                color:#146941; background:#fff; cursor:pointer; }
            button[type=submit] { color:#fff; background:#146941; }
            button:disabled { opacity:.55; cursor:default; }
        </style>
        <dialog aria-labelledby="titulo">
            <h2 id="titulo">SondasMar Exportador</h2>
            <form>
                <fieldset disabled>
                    <div id="opcoes"></div>
                    <label for="busca">Buscar sonda</label>
                    <input id="busca" type="search" placeholder="Sigla ou nome">
                    <div id="sondas" role="group" aria-label="Sondas marítimas"></div>
                </fieldset>
                <p role="status">Carregando a lista de pendências…</p>
                <footer><button type="button">Fechar</button><button type="submit" disabled>Exportar Excel</button></footer>
            </form>
        </dialog>`;
    const painel = raiz.querySelector('dialog');
    const formulario = raiz.querySelector('form');
    const campos = raiz.querySelector('fieldset');
    const fechar = raiz.querySelector('button[type=button]');
    const exportar = raiz.querySelector('button[type=submit]');
    const mensagem = raiz.querySelector('[role=status]');
    const busca = raiz.querySelector('#busca');
    const controlador = new AbortController();
    fechar.addEventListener('click', () => painel.close());
    painel.addEventListener('close', () => {
        controlador.abort();
        hospedeiro.remove();
    }, { once: true });
    document.body.append(hospedeiro);
    painel.showModal();

    async function iniciar() {
        const lista = await consultarLista(AbortSignal.any([controlador.signal, AbortSignal.timeout(30000)]));
        controlador.signal.throwIfAborted();
        if (!lista.sondas.length) {
            mensagem.textContent = 'A lista inicial do SondasMar está sem pendências de sondas.';
            return;
        }
        const ordenar = (a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });
        const opcoes = filtrosDisponiveis.map(([titulo, , booleano], indice) => {
            const controle = document.createElement('div');
            const rotulo = document.createElement('label');
            const seletor = document.createElement('select');
            seletor.id = `filtro-${indice}`;
            rotulo.htmlFor = seletor.id;
            rotulo.textContent = titulo;
            const valores = [...new Set(lista.registros.map(item => item.filtros[indice]).filter(Boolean))].sort(ordenar);
            seletor.add(new Option('Todos', ''));
            const itens = booleano ? [['Sim', 'true'], ['Não', 'false']] : valores.map(valor => [valor, valor]);
            itens.forEach(([texto, valor]) => seletor.add(new Option(texto, valor)));
            controle.append(rotulo, seletor);
            raiz.querySelector('#opcoes').append(controle);
            return { titulo, seletor };
        });
        const grupo = raiz.querySelector('#sondas');
        const normalizar = texto => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
        const sondas = lista.sondas.sort((a, b) => ordenar(a.sigla || a.nome, b.sigla || b.nome));
        const selecao = sondas.map(sonda => {
            const texto = [sonda.sigla, sonda.nome].filter(Boolean).join(' - ');
            const rotulo = document.createElement('label');
            const caixa = document.createElement('input');
            caixa.type = 'checkbox';
            rotulo.append(caixa, ' ' + texto);
            grupo.append(rotulo);
            return { rotulo, caixa, sonda, texto: normalizar(texto) };
        });
        busca.addEventListener('input', () => {
            const termo = normalizar(busca.value);
            for (const { rotulo, texto } of selecao) {
                rotulo.hidden = !texto.includes(termo);
            }
        });
        campos.disabled = false;
        exportar.disabled = false;
        mensagem.textContent = 'Selecione pelo menos uma sonda.';
        busca.focus();

        formulario.addEventListener('submit', async evento => {
            evento.preventDefault();
            if (exportar.disabled) return;
            const escolhidas = selecao.filter(({ caixa }) => caixa.checked).map(({ sonda }) => sonda);
            if (!escolhidas.length) {
                mensagem.textContent = 'Selecione pelo menos uma sonda.';
                return;
            }
            const valores = opcoes.map(({ seletor }) => seletor.value);
            const filtros = opcoes.filter(({ seletor }) => seletor.value)
                .map(({ titulo, seletor }) => [titulo, seletor.selectedOptions[0].text]);
            const codigosSondas = new Set(escolhidas.map(({ codigo }) => codigo));
            const encontrados = lista.registros.filter(item => codigosSondas.has(item.sonda) &&
                valores.every((valor, indice) => !valor || item.filtros[indice] === valor));
            campos.disabled = true;
            exportar.disabled = true;
            mensagem.textContent = `Consultando ${encontrados.length} pendência(s)…`;
            const momento = new Date();
            try {
                const registros = await consultarPendencias(
                    encontrados,
                    AbortSignal.any([controlador.signal, AbortSignal.timeout(180000)]),
                    (feitas, total) => {
                        mensagem.textContent = `Consultadas ${feitas} de ${total} pendências…`;
                    }
                );
                mensagem.textContent = 'Preparando o Excel…';
                const excel = await carregarExcel();
                const livro = criarLivro(excel, { registros, encontrados, sondas: escolhidas, filtros, momento });
                const buffer = await livro.xlsx.writeBuffer();
                controlador.signal.throwIfAborted();
                baixar(buffer, momento, escolhidas);
                mensagem.textContent = registros.length
                    ? `Download solicitado ao Edge com ${registros.length} pendência(s).`
                    : 'Nenhuma pendência para os filtros selecionados. Excel com total zero solicitado ao Edge.';
            } catch (erro) {
                mensagem.textContent = `Falha na exportação. ${detalharErro(erro)}`;
            } finally {
                campos.disabled = false;
                exportar.disabled = false;
            }
        });
    }

    function detalharErro(erro) {
        return erro.name === 'TimeoutError' ? 'A consulta excedeu o tempo de espera.' : erro.message;
    }
    iniciar().catch(erro => {
        mensagem.textContent = `Falha ao carregar a lista. ${detalharErro(erro)}`;
    });
})();
