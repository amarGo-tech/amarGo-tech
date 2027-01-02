import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../styles.css";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { reloadWhenOutdated } from "../../shared/freshVersion";
import { StoreApp } from "./StoreApp";

reloadWhenOutdated();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <StoreApp />
    </ErrorBoundary>
  </StrictMode>,
);
