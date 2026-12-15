import { createSearchService, SearchService } from "./search-service";
import { searchAdapter } from "../../infrastructure/tauri/search-adapter";

export const searchService: SearchService = createSearchService(searchAdapter);

export { SearchService };
