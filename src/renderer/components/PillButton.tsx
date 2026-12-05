import type { ButtonHTMLAttributes } from 'react'

export function PillButton({ large, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { large?: boolean }) {
  return <button type="button" className={`pill${large ? ' lg' : ''}${className ? ' ' + className : ''}`} {...rest} />
}
