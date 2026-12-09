export function Notice({ message, tone = "error" }: { message: string | null; tone?: "error" | "info" }) {
  if (message === null) return null;
  return (
    <p className={tone === "error" ? "notice" : "notice notice-info"} role={tone === "error" ? "alert" : "status"}>
      {message}
    </p>
  );
}
