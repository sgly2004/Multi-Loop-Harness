import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { I18nProvider } from "@/context/I18nContext";
import { OrganizationProvider } from "@/context/OrganizationContext";
import { SidebarProvider } from "@/context/SidebarContext";
import { ThemeProvider } from "@/context/ThemeContext";
import { HarnessApp } from "@/shell/HarnessApp";
import { HashRouter } from "react-router-dom";
import "@/index.css";
import "@/motion.css";
import "@/host/native-theme.css";

if (typeof document !== "undefined" && navigator.userAgent.includes("Electron")) {
  document.documentElement.dataset.collweElectron = "1";
}

const queryClient = new QueryClient();

export function HarnessClient() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <I18nProvider>
          <OrganizationProvider>
            <TooltipProvider>
              <SidebarProvider>
                <HashRouter>
                  <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
                    <HarnessApp />
                  </div>
                </HashRouter>
              </SidebarProvider>
            </TooltipProvider>
          </OrganizationProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
