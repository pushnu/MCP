import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "danger";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  tall?: boolean;
}

/** Figma "버튼 / primary·secondary·danger". */
export function Button({ variant = "secondary", tall = false, className, type = "button", ...rest }: Props) {
  const classes = [
    "btn",
    variant === "primary" ? "btn-primary" : variant === "danger" ? "btn-danger" : "",
    tall ? "btn-tall" : "",
    className ?? "",
  ];
  return <button type={type} className={classes.filter(Boolean).join(" ")} {...rest} />;
}
