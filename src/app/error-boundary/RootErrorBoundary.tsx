import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { logger } from "../../infrastructure/logging/logger";
import { Button } from "../../components/ui/Button";
import "./RootErrorBoundary.css";

interface RootErrorBoundaryProps {
  readonly children: ReactNode;
}

interface RootErrorBoundaryState {
  readonly error: Error | null;
}

function ErrorFallback() {
  const { t } = useTranslation();

  return (
    <div className="root-error" role="alert">
      <h1>{t("errors.boundaryTitle")}</h1>
      <p>{t("errors.boundaryDescription")}</p>
      <Button type="button" onClick={() => window.location.reload()}>
        {t("errors.reload")}
      </Button>
    </div>
  );
}

export class RootErrorBoundary extends Component<
  RootErrorBoundaryProps,
  RootErrorBoundaryState
> {
  state: RootErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): RootErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logger.error("Root error boundary caught render error", error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.error) {
      return <ErrorFallback />;
    }
    return this.props.children;
  }
}
