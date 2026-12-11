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
  && rm -rf /var/lib/apt/lists/*

# Cria usuário não-root dedicado e prepara volumes persistentes do repositório e estado.
RUN useradd --create-home --shell /bin/bash vigia \
  && mkdir -p /opt/noria /dados/repo /dados/vigia /home/vigia/.ssh \
  && chmod 700 /home/vigia/.ssh \
  && chown -R vigia:vigia /opt/noria /dados /home/vigia

COPY --chown=vigia:vigia . /opt/noria

USER vigia

ENV HOME=/home/vigia \
    PATH="/home/vigia/.local/bin:${PATH}" \
    NODE_ENV=production \
    NORIA_VIGIA_REPO=/dados/repo \
    NORIA_VIGIA_REPO_DIR=/dados/repo \
    NORIA_VIGIA_HOME=/dados/vigia \
    NORIA_VIGIA_PORTA=8787 \
    NORIA_VIGIA_HOST=0.0.0.0

# Instala o Claude Code CLI com o instalador oficial sob o usuário não-root.
RUN curl -fsSL https://claude.ai/install.sh | bash \
  && claude --version

WORKDIR /dados/repo

VOLUME ["/dados/repo", "/dados/vigia"]

EXPOSE 8787

CMD ["node", "/opt/noria/ops/vigia/servico.cjs"]
