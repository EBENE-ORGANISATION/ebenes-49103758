import type { ReactNode } from "react";

export function IconeBascule({ actif, de, vers }: { actif: boolean; de: ReactNode; vers: ReactNode }) {
  const transition = "col-start-1 row-start-1 transition-[opacity,transform,filter] duration-150";
  const masque = "opacity-0 scale-75 blur-[2px]";
  const visible = "opacity-100 scale-100 blur-0";

  return (
    <span className="inline-grid">
      <span aria-hidden={actif} className={`${transition} ${actif ? masque : visible}`}>{de}</span>
      <span aria-hidden={!actif} className={`${transition} ${actif ? visible : masque}`}>{vers}</span>
    </span>
  );
}
