import { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

interface Props {
  label: string;
  value: string;
  tone?: "destructive" | "warning";
  alerte?: string;
  hint?: string;
  icon?: ReactNode;
}

export const StatCard = ({ label, value, tone, alerte, hint, icon }: Props) => (
  <div className="stat-card">
    <div className="flex items-start justify-between gap-2">
      <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide">{label}</p>
      {(icon || tone) && (
        <div className="flex shrink-0 items-center gap-2">
          {icon}
          {tone && (
            <>
              <AlertTriangle className={tone === "warning" ? "size-4 text-warning" : "size-4 text-destructive"} aria-hidden="true" />
              <span className="sr-only">{alerte ?? (tone === "warning" ? "À surveiller" : "Négatif")}</span>
            </>
          )}
        </div>
      )}
    </div>
    <p className="amount text-lg sm:text-2xl leading-tight mt-1 break-words text-foreground">{value}</p>
    {hint && <p className="text-[11px] text-muted-foreground mt-1">{hint}</p>}
  </div>
);
