import {
  type AdminClientOptions,
  type AdminOperationRequest,
  type AdminOperationResult,
  HonuaAdminClient,
} from "../control-plane/admin-client.js";
import {
  ADMIN_API_OPERATION_COUNT,
  ADMIN_OPERATIONS,
  type AdminOperationDescriptor,
  type AdminOperationId,
} from "../control-plane/generated/admin-operations.js";

/** Thin typed escape hatch over all 456 pinned Admin OpenAPI operations. */
export class HonuaAdminRawClient {
  private readonly client: HonuaAdminClient;

  public constructor(clientOrOptions: HonuaAdminClient | AdminClientOptions) {
    this.client = clientOrOptions instanceof HonuaAdminClient ? clientOrOptions : new HonuaAdminClient(clientOrOptions);
  }

  /** Total number of generated Admin OpenAPI operations pinned in this SDK. */
  public get operationCount(): typeof ADMIN_API_OPERATION_COUNT {
    return ADMIN_API_OPERATION_COUNT;
  }

  /** Underlying {@link HonuaAdminClient} executing the HTTP requests. */
  public get adminClient(): HonuaAdminClient {
    return this.client;
  }

  /** Invoke any pinned Admin OpenAPI operation by its typed `operationId`. */
  public call<Id extends AdminOperationId>(
    operationId: Id,
    request: AdminOperationRequest<Id>,
  ): Promise<AdminOperationResult<Id>> {
    return this.client.call(operationId, request);
  }

  /** List all pinned Admin OpenAPI operation IDs. */
  public listOperations(): readonly AdminOperationId[] {
    return Object.keys(ADMIN_OPERATIONS) as AdminOperationId[];
  }

  /** Return the static descriptor (HTTP method, path, tags, content types) for an operation. */
  public describeOperation<Id extends AdminOperationId>(operationId: Id): AdminOperationDescriptor {
    return ADMIN_OPERATIONS[operationId];
  }

  /** Type guard verifying whether a runtime string is a pinned Admin OpenAPI operation ID. */
  public hasOperation(operationId: string): operationId is AdminOperationId {
    return Object.prototype.hasOwnProperty.call(ADMIN_OPERATIONS, operationId);
  }
}

/** Create a typed raw Admin OpenAPI client over a {@link HonuaAdminClient} or options. */
export function createAdminRawClient(clientOrOptions: HonuaAdminClient | AdminClientOptions): HonuaAdminRawClient {
  return new HonuaAdminRawClient(clientOrOptions);
}
