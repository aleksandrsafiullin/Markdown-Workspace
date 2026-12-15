import type {
  DirectoryListing,
  ListDirectoryPageRequest,
} from "../../domain/workspace/directory";

export interface DirectoryPort {
  listDirectoryPage(request: ListDirectoryPageRequest): Promise<DirectoryListing>;
  cancelDirectoryListing(operationId: string): Promise<boolean>;
}
