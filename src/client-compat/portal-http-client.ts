import { PortalHttpClient as BasePortalHttpClient } from "../portal/http-client.js";
import { clientConfig, isCredentialTargetTrusted } from "./client-config.js";
import { identityManager } from "./identity-manager.js";

export {
  PortalError,
  isPortalFeatureService,
  isPortalImageService,
  type PortalCompatOptions,
  type PortalGenerateTokenOptions,
  type PortalGetItemOptions,
  type PortalHttpClientOptions,
  type PortalInfo,
  type PortalItem,
  type PortalOpenOptions,
  type PortalRequestOptions,
  type PortalResolvedFeatureService,
  type PortalSearchOptions,
  type PortalSearchResult,
  type PortalSelf,
  type PortalTokenCredential,
} from "../portal/http-client.js";

/**
 * Compatibility Portal HTTP client extending `@honua/sdk-js/portal`'s
 * {@link BasePortalHttpClient} with `clientConfig` and `identityManager`
 * integration.
 */
export class PortalHttpClient extends BasePortalHttpClient {
  protected override defaultPortalUrl(): string {
    return clientConfig.portalUrl;
  }

  protected override defaultApiKey(): string | undefined {
    return clientConfig.apiKey;
  }

  protected override findStoredToken(server: string): string | undefined {
    return identityManager.findCredential(server)?.token;
  }

  protected override registerStoredToken(server: string, token: string, expiresAtMs?: number): void {
    identityManager.registerToken({
      server,
      token,
      ...(expiresAtMs !== undefined ? { expires: expiresAtMs } : {}),
    });
  }

  protected override isConfiguredTrustedTarget(baseUrl: string): boolean {
    return isCredentialTargetTrusted(baseUrl, this.sharingRestBase);
  }
}
