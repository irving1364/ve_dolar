/** Único correo con permisos de administración (ajustes de toda la app). */
export const ADMIN_EMAIL = "irving1364@gmail.com";

export function isAdminEmail(email: string | null | undefined): boolean {
  return !!email && email === ADMIN_EMAIL;
}
