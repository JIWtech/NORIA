# Imagem do Vigia de erros da IA (NORIA) para o Easypanel.
# Build a partir da raiz do repositório: docker build -f ops/vigia/Dockerfile .
FROM node:24-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    bubblewrap \
    socat \
    openssh-client \
    sudo \
    procps \
  && rm -rf /var/lib/apt/lists/*

# Dois usuários sem root:
# - vigia: o serviço. Guarda estado, credenciais do GitHub e as senhas do ambiente; publica.
# - investigador: só roda o Claude. Não lê o ambiente do serviço nem /dados/vigia e /home/vigia (700).
#   Divide com o vigia, pelo grupo vigia, o repositório, as worktrees, os pacotes e o simulador.
# O sandbox do Claude (bubblewrap) não cria namespaces dentro do container; esse usuário substitui ele.
# O sudo só permite vigia → investigador, nunca o contrário nem root.
RUN useradd --create-home --shell /bin/bash vigia \
  && useradd --create-home --shell /bin/bash -g vigia investigador \
  && mkdir -p /opt/noria /dados/repo /dados/vigia /home/vigia/.ssh \
  && chown -R vigia:vigia /opt/noria /dados /home/vigia \
  && chmod 700 /home/vigia /home/vigia/.ssh /home/investigador /dados/vigia \
  && printf '%s\n' \
    'Defaults:vigia !use_pty, !lecture' \
    'Defaults>investigador umask=0007, umask_override' \
    'vigia ALL=(investigador) NOPASSWD:SETENV: ALL' \
    > /etc/sudoers.d/vigia-investigador \
  && chmod 0440 /etc/sudoers.d/vigia-investigador \
  && visudo -cf /etc/sudoers.d/vigia-investigador

COPY --chown=vigia:vigia . /opt/noria

# Claude Code CLI com o instalador oficial, na home do investigador. Commits do investigador saem
# com a identidade do vigia; o repositório é do usuário vigia, então o git precisa confiar nele.
USER investigador
ENV HOME=/home/investigador
RUN curl -fsSL https://claude.ai/install.sh | bash \
  && /home/investigador/.local/bin/claude --version \
  && git config --global user.name "Vigia NORIA" \
  && git config --global user.email "vigia@noria.invalid" \
  && git config --global --add safe.directory '*'

USER vigia

ENV HOME=/home/vigia \
    NODE_ENV=production \
    NORIA_VIGIA_REPO=/dados/repo \
    NORIA_VIGIA_REPO_DIR=/dados/repo \
    NORIA_VIGIA_HOME=/dados/vigia \
    NORIA_VIGIA_PORTA=8787 \
    NORIA_VIGIA_HOST=0.0.0.0 \
    NORIA_VIGIA_USUARIO_CLAUDE=investigador \
    NORIA_SIMULADOR_DIR=/tmp/noria-simulador

WORKDIR /dados/repo

VOLUME ["/dados/repo", "/dados/vigia"]

EXPOSE 8787

CMD ["node", "/opt/noria/ops/vigia/servico.cjs"]
