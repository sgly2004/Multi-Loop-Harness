import { QuickCaptureOverlay } from "@/features/quick-capture/QuickCaptureOverlay";
import { CoworkPage } from "@/pages/CoworkPage";
import { DesignGuide } from "@/pages/DesignGuide";
import { ContextPage } from "@/pages/ContextPage";
import { LongTermPage } from "@/pages/LongTermPage";
import { PluginPanelPage } from "@/pages/PluginPanelPage";
import { PluginsPage } from "@/pages/PluginsPage";
import { SettingsPageRoute } from "@/pages/SettingsPage";
import { TaskBoardPage } from "@/pages/TaskBoardPage";
import { Navigate, Route, Routes, useParams } from "react-router-dom";

function IssuePathRedirect() {
  const params = useParams<{ "*"?: string }>();
  const rest = params["*"] ?? "";
  return <Navigate to={rest ? `/tasks/${rest}` : "/tasks"} replace />;
}

export function HarnessApp() {
  return (
    <>
      <Routes>
        <Route path="/" element={<Navigate to="/tasks" replace />} />
        <Route path="/design-guide" element={<DesignGuide />} />
        <Route path="/tasks/*" element={<TaskBoardPage />} />
        <Route path="/issues/*" element={<IssuePathRedirect />} />
        <Route path="/cowork/*" element={<CoworkPage />} />
        <Route path="/long-term/*" element={<LongTermPage />} />
        <Route path="/context/*" element={<ContextPage />} />
        <Route path="/plugins/*" element={<PluginsPage />} />
        <Route path="/panels/:panelId" element={<PluginPanelPage />} />
        <Route path="/settings/*" element={<SettingsPageRoute />} />
      </Routes>
      <QuickCaptureOverlay />
    </>
  );
}
