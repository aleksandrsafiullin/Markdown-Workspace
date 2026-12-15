import { createQuickOpenService, QuickOpenService } from "./quick-open-service";
import { quickOpenAdapter } from "../../infrastructure/tauri/quick-open-adapter";

export const quickOpenService: QuickOpenService =
  createQuickOpenService(quickOpenAdapter);

export { QuickOpenService };
