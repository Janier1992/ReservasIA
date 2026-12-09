import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { useOrganization } from "@/hooks/useOrganization";
import { buttonVariants } from "@/components/ui/button";

/**
 * "Volver al panel" en las páginas públicas del negocio (reservas y pedidos).
 * Solo lo ve quien inició sesión y es miembro de ESE negocio (el dueño o su
 * equipo revisando su página): los clientes nunca lo ven. Al volver, deja
 * elegido ese negocio en el panel por si la persona maneja varios.
 */
export function BackToPanelLink({ slug }: { slug: string }) {
  const { memberships, setCurrentOrganizationId } = useOrganization();
  const membership = memberships.find((m) => m.organizations?.slug === slug);
  if (!membership) return null;

  return (
    <Link
      to="/dashboard"
      onClick={() => setCurrentOrganizationId(membership.organization_id)}
      className={buttonVariants({
        variant: "outline",
        size: "sm",
        className: "mb-6",
      })}
    >
      <ArrowLeft className="h-4 w-4" /> Volver al panel
    </Link>
  );
}
