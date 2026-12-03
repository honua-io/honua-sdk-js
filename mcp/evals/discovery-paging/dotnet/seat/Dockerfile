FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS node
FROM mcr.microsoft.com/dotnet/sdk@sha256:65f3c7c6a25a239ab3e6719f2896147e7b68242ff2d8818dd70498bde6ef8bea
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN rm -rf /usr/share/dotnet/sdk /usr/share/dotnet/sdk-manifests /usr/share/dotnet/packs /usr/share/dotnet/templates \
    && mkdir /home/node
ADD sdk.tar.gz /opt/honua/lib/
COPY --chmod=0755 honua-pwsh /usr/local/bin/honua-pwsh
COPY --chmod=0644 invoke.ps1 /opt/honua/invoke.ps1
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision="${SOURCE_REVISION}"
ENV POWERSHELL_TELEMETRY_OPTOUT=1 DOTNET_CLI_TELEMETRY_OPTOUT=1
