interface AppLogoProps {
  className?: string;
}

export function AppLogo({ className = 'h-16 w-16' }: AppLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 100 100"
      className={className}
      aria-hidden="true"
    >
      <circle cx="50" cy="50" r="48" fill="#0F172A" />
      <circle cx="41" cy="58" r="28" fill="#0EA5E9" />
      <polygon points="36,53 75,14 86,25 47,64" fill="#F97316" />
      <circle cx="79" cy="21" r="11" fill="#F97316" />
      <circle cx="41" cy="58" r="11" fill="#FFFFFF" />
    </svg>
  );
}
