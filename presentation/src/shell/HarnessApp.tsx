import { QuickCaptureOverlay } from "@/features/quick-capture/QuickCaptureOverlay";
import { CoworkPage } from "@/pages/CoworkPage";
import { DesignGuide } from "@/pages/DesignGuide";
import { ContextPage } from "@/pages/ContextPage";
import { LongTermPage } from "@/pages/LongTermPage";
import { PluginsPage } from "@/pages/PluginsPage";
import { SettingsPageRoute } from "@/pages/SettingsPage";
import { TaskBoardPage } from "@/pages/TaskBoardPage";
import { Navigate, Route, Routes } from "react-router-dom";

export function HarnessApp() {
  return (
    <>
      <Routes>
        <Route path="/" element={<Navigate to="/tasks" replace />} />
        <Route path="/design-guide" element={<DesignGuide />} />
        <Route path="/tasks/*" element={<TaskBoardPage />} />
        <Route path="/cowork/*" element={<CoworkPage />} />
        <Route path="/long-term/*" element={<LongTermPage />} />
        <Route path="/context/*" element={<ContextPage />} />
        <Route path="/plugins/*" element={<PluginsPage />} />
        <Route path="/settings/*" element={<SettingsPageRoute />} />
      </Routes>
      <QuickCaptureOverlay />
    </>
  );
}
