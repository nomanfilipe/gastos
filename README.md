# Gastos da família

Site privado para controlar as finanças da casa: painel do mês, lançamentos, contas a pagar, cartões, viagens e orçamento por categoria. Cada pessoa da família entra com o próprio login, e só quem foi convidado tem acesso.

Endereço planejado: `gastos.filipenoman.com.br`.

## Como funciona

- **Tela:** HTML, CSS e JavaScript puros em `public/`, publicados na Vercel.
- **Login e banco:** Supabase (Postgres). As regras de acesso por linha (RLS) ficam no banco, em `supabase/schema.sql`: cada linha pertence a uma família, e o banco só entrega a linha a quem é membro dela.
- **Chaves:** nenhuma chave fica no código. Na hora do deploy, `scripts/write-config.mjs` gera `public/config.js` a partir das variáveis de ambiente da Vercel. Esse arquivo está no `.gitignore`.
- **Cartões:** o site guarda só o apelido e os 4 últimos dígitos. O banco recusa qualquer outra coisa.

## Passo a passo para colocar no ar

Os passos abaixo criam contas e mexem no domínio, então são feitos por você.

### 1. Supabase

1. Crie uma conta em supabase.com e um projeto novo, na região **South America (São Paulo)**. Guarde a senha do banco num gerenciador de senhas.
2. Abra **SQL Editor**, cole o conteúdo inteiro de `supabase/schema.sql` e clique em **Run**.
3. Em **Authentication › Sign In / Providers**, deixe **Email** ligado e **desligue "Allow new users to sign up"**. Assim ninguém cria conta pelo site.
4. Em **Authentication › URL Configuration**, coloque `https://gastos.filipenoman.com.br` em **Site URL** e também em **Redirect URLs**.
5. Em **Project Settings › API**, copie a **Project URL** e a chave **anon / publishable**. Nunca use a chave `service_role` ou `secret` no site.

### 2. Vercel

1. Entre em vercel.com com a sua conta do GitHub e importe este repositório.
2. Em **Environment Variables**, crie `SUPABASE_URL` e `SUPABASE_ANON_KEY` com os valores do passo 1.5.
3. Clique em **Deploy**. O build roda `npm run build`, que gera o `config.js`.

### 3. Subdomínio no Registro.br

1. Na Vercel, abra o projeto › **Settings › Domains** e adicione `gastos.filipenoman.com.br`. A Vercel mostra o valor do registro CNAME.
2. No Registro.br, na zona DNS de `filipenoman.com.br`, crie um registro **CNAME** com nome `gastos` e o valor que a Vercel mostrou. Não mexa nos outros registros: o site principal e o `voos` continuam como estão.
3. Espere a Vercel mostrar o domínio como válido. O HTTPS sai sozinho.

### 4. Primeiro acesso

1. No painel da Supabase, em **Authentication › Users › Add user › Send invitation**, convide o seu próprio e-mail. Pelo link do e-mail você entra no site e define a sua senha.
2. Na tela de primeiro acesso, informe seu nome e o nome da família e clique em **Criar família**. Você vira o administrador, e as categorias padrão já vêm criadas.
3. Em **Família › Segundo fator**, ligue o código do app autenticador.

### 5. Convidar outra pessoa

1. No site, em **Família › Convites**, libere o e-mail da pessoa.
2. No painel da Supabase, em **Authentication › Users › Add user › Send invitation**, convide o mesmo e-mail.
3. A pessoa abre o link, define a senha e já entra na família. Depois ela liga o segundo fator em **Família**.

Se o e-mail do convite não chegar, crie a conta em **Add user › Create new user** com uma senha provisória e **Auto confirm user** marcado. No primeiro login o site pede para a pessoa trocar essa senha por uma só dela, e depois a coloca na família.

### 6. Depois que os dois tiverem o segundo fator

No fim de `supabase/schema.sql` há um bloco comentado que passa a exigir o código do app autenticador para ler qualquer dado. Rode esse bloco no SQL Editor só quando os dois já tiverem o segundo fator ligado.

## Backup

O plano gratuito da Supabase não faz backup automático. Use **Lançamentos › Exportar CSV** de vez em quando e guarde o arquivo numa pasta sua. Se quiser backup diário com 7 dias de histórico, o plano Pro da Supabase faz isso.

O plano gratuito também pausa o projeto depois de uma semana sem nenhum acesso, com aviso por e-mail antes. Os dados ficam guardados e o projeto volta pelo botão **Resume project** no painel.

## Rodar localmente

```bash
SUPABASE_URL=https://SEU-PROJETO.supabase.co SUPABASE_ANON_KEY=sua-chave-anon npm run build
npx serve public
```

Para testar o login localmente, inclua `http://localhost:3000` em **Redirect URLs** na Supabase.

## Estrutura

```
public/index.html        telas
public/styles.css        visual
public/app.js            lógica e chamadas à Supabase
supabase/schema.sql      tabelas, funções e regras de acesso
scripts/write-config.mjs gera public/config.js no deploy
vercel.json              build e cabeçalhos de segurança
```
