import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

// Glass buttons (D30): primary is the indigo → violet gradient with a soft glow; outline is frosted glass.
// Sizes (D49): 40px by default, 36px for `sm`; on a touch screen they grow to 44/40px so a thumb hits them.
const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-semibold whitespace-nowrap outline-none select-none focus-visible:ring-3 focus-visible:ring-brand/35 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-brand-gradient text-primary-foreground shadow-[0_8px_20px_-8px_var(--glow),inset_0_1px_0_rgba(255,255,255,0.25)] transition-[filter,box-shadow,transform] hover:brightness-110 hover:shadow-[0_10px_24px_-8px_var(--glow),inset_0_1px_0_rgba(255,255,255,0.25)] active:scale-[0.98] motion-reduce:transform-none",
        outline:
          "border-edge bg-card text-foreground shadow-[var(--shadow-1)] backdrop-blur-xl hover:border-brand/35 hover:bg-muted aria-expanded:bg-muted transition-[background-color,border-color,color,transform] active:scale-[0.98] motion-reduce:transform-none",
        secondary:
          "border-edge bg-secondary text-secondary-foreground hover:bg-muted aria-expanded:bg-muted",
        ghost:
          "text-foreground/80 hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        destructive:
          "border-destructive/60 bg-destructive/10 text-destructive hover:bg-destructive/15 focus-visible:ring-destructive/30",
        link: "text-brand-text underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 gap-2 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3 pointer-coarse:h-11",
        xs: "h-8 gap-1 rounded-lg px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3.5 pointer-coarse:h-9",
        sm: "h-9 gap-1.5 rounded-lg px-3 text-xs [&_svg:not([class*='size-'])]:size-4 pointer-coarse:h-10",
        lg: "h-11 gap-2 px-5",
        icon: "size-10 pointer-coarse:size-11",
        "icon-xs": "size-8 rounded-lg [&_svg:not([class*='size-'])]:size-4 pointer-coarse:size-9",
        "icon-sm": "size-9 rounded-lg pointer-coarse:size-10",
        "icon-lg": "size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
