# ==============================================================================
# Stage 1: Builder - Ubuntu 24.04 + Node.js + Python deps
# ==============================================================================
FROM ubuntu:24.04 AS builder

ENV DEBIAN_FRONTEND=noninteractive \
    LC_ALL=C.UTF-8 \
    LANG=C.UTF-8 \
    NODE_ENV=production \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    VIRTUAL_ENV=/opt/venv \
    PATH=/opt/venv/bin:$PATH

WORKDIR /app

# Setup Node.js repo and install builder deps
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates curl gnupg python3 python3-venv \
    && mkdir -p /etc/apt/keyrings \
    && curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
        | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg \
    && echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_26.x nodistro main" \
        > /etc/apt/sources.list.d/nodesource.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends nodejs

# Build Python venv
RUN python3 -m venv "$VIRTUAL_ENV"
COPY requirements.txt ./
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --upgrade pip \
    && pip install -r requirements.txt \
    && pip uninstall --yes pip

# Install Node dependencies
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --no-audit --no-fund

# ==============================================================================
# Stage 2: Runtime slicers - extract AppImages
# resources/web is dropped: it only serves the Orca GUI and bundles vulnerable JavaScript libraries.
# ==============================================================================
FROM ubuntu:24.04 AS slicer-base

ENV DEBIAN_FRONTEND=noninteractive
WORKDIR /tmp

ARG PRUSA_APPIMAGE_URL="https://github.com/prusa3d/PrusaSlicer/releases/download/version_2.8.1/PrusaSlicer-2.8.1+linux-x64-newer-distros-GTK3-202409181416.AppImage"
ARG ORCA_APPIMAGE_URL="https://github.com/OrcaSlicer/OrcaSlicer/releases/download/v2.3.1/OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.3.1.AppImage"
ARG PRUSA_APPIMAGE_SHA256="565f2f4bd4dbb05904a459d54db1916b6932124709c1d17b5aacfe9f5f2f1b03"
ARG ORCA_APPIMAGE_SHA256="f199e5408914efdbbbfa4fd6752cd6ad4727209b488bc47bff9a0da5f053a701"

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates wget \
    && wget -q "$PRUSA_APPIMAGE_URL" -O PrusaSlicer.AppImage \
    && echo "$PRUSA_APPIMAGE_SHA256  PrusaSlicer.AppImage" | sha256sum -c - \
    && chmod +x PrusaSlicer.AppImage \
    && ./PrusaSlicer.AppImage --appimage-extract \
    && mv squashfs-root prusa-squashfs-root \
    && wget -q "$ORCA_APPIMAGE_URL" -O OrcaSlicer.AppImage \
    && echo "$ORCA_APPIMAGE_SHA256  OrcaSlicer.AppImage" | sha256sum -c - \
    && chmod +x OrcaSlicer.AppImage \
    && ./OrcaSlicer.AppImage --appimage-extract \
    && mv squashfs-root orca-squashfs-root \
    && rm -rf orca-squashfs-root/resources/web

# ==============================================================================
# Stage 3: Final runtime - Ubuntu 24.04 (Optimized for size & security)
# ==============================================================================
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive \
    LC_ALL=C.UTF-8 \
    LANG=C.UTF-8 \
    NODE_ENV=production \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    VIRTUAL_ENV=/opt/venv \
    PATH=/opt/venv/bin:$PATH

WORKDIR /app

# 1. Create unprivileged user first (fixed ids: the mounted host folders must belong to them)
RUN groupadd --system --gid 999 slicer \
    && useradd --system --uid 999 --gid slicer --create-home --home-dir /home/slicer --shell /usr/sbin/nologin slicer

# 2. Install all runtime dependencies, Node.js, and perform aggressive cleanup in ONE layer
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
        ca-certificates curl gnupg python3 \
        libglu1-mesa libgtk-3-0 libegl1 libwebkit2gtk-4.1-0 \
        libgomp1 libosmesa6 libxft2 libxinerama1 \
    && mkdir -p /etc/apt/keyrings \
    && curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
        | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg \
    && echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_26.x nodistro main" \
        > /etc/apt/sources.list.d/nodesource.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends nodejs \
    && apt-get purge -y --auto-remove curl gnupg \
    && rm -rf /usr/lib/node_modules/npm /usr/bin/npm /usr/bin/npx /usr/bin/corepack \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/* /tmp/*

# 3. Copy extracted slicers (Owned by root - slicer user only needs execute permissions)
COPY --from=slicer-base /tmp/prusa-squashfs-root /opt/prusaslicer
COPY --from=slicer-base /tmp/orca-squashfs-root /opt/orcaslicer
RUN ln -sf /opt/prusaslicer/AppRun /usr/local/bin/prusa-slicer \
    && ln -sf /opt/orcaslicer/AppRun /usr/local/bin/orca-slicer

# 4. Copy dependencies (Owned by root - highly secure, read-only for app)
COPY --from=builder /opt/venv /opt/venv
COPY --from=builder /app/node_modules ./node_modules

# 5. Copy application code (Owned by root - a compromised slicer process cannot change it)
COPY app/ package.json ./
RUN python3 -m compileall -q -d /app ./*.py

# 6. Runtime directories are the only writable part of WORKDIR (/app): input/, output/, configs/
COPY --chown=slicer:slicer configs/ ./configs/
RUN mkdir -p input output \
    && chown slicer:slicer input output configs

# Switch to safe user
USER slicer

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=5 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health',{signal:AbortSignal.timeout(5000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "server.js"]
