import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../styles.css";
import "./admin.css";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { reloadWhenOutdated } from "../../shared/freshVersion";
import { AdminApp } from "./AdminApp";

reloadWhenOutdated();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <AdminApp />
    </ErrorBoundary>
  </StrictMode>,
);
