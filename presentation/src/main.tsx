import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { I18nProvider } from "@/context/I18nContext";
import { OrganizationProvider } from "@/context/OrganizationContext";
import { ThemeProvider } from "@/context/ThemeContext";
import { SidebarProvider } from "@/context/SidebarContext";
import { HarnessApp } from "@/shell/HarnessApp";
import "@/index.css";
import "@/motion.css";
import "@/host/native-theme.css";

const queryClient = new QueryClient();

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <I18nProvider>
          <OrganizationProvider>
            <TooltipProvider>
              <SidebarProvider>
                <BrowserRouter>
                  <HarnessApp />
                </BrowserRouter>
              </SidebarProvider>
            </TooltipProvider>
          </OrganizationProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
