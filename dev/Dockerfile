FROM node:24-trixie-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates squashfs-tools util-linux mount fdisk dosfstools gpgv \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY package.json ./
COPY Builder/package*.json Builder/
COPY Installer/package*.json Installer/
COPY Agent/package*.json Agent/
RUN npm run setup
COPY Builder/ Builder/
COPY Installer/ Installer/
COPY Agent/ Agent/

FROM debian:trixie-slim AS vm
RUN apt-get update && apt-get install -y --no-install-recommends \
    qemu-system-x86 ovmf novnc websockify socat \
    && rm -rf /var/lib/apt/lists/*
# Open noVNC at localhost:6080 with automatic connection and scaling.
RUN echo '<meta http-equiv="refresh" content="0;url=vnc.html?autoconnect=true&amp;resize=scale">' > /usr/share/novnc/index.html
COPY dev/entrypoint.sh /entrypoint.sh
ENTRYPOINT ["sh", "/entrypoint.sh"]
