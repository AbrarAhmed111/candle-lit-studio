/**
 * A field people never see. Spam bots fill in every input, so a form that
 * arrives with this filled is not sent. Browsers and password managers can
 * fill it too, so its name must not look like a company, website or address,
 * and the form asks for a second press instead of pretending it was sent.
 */
export default function Honeypot({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
      <label>
        Leave this empty
        <input
          tabIndex={-1}
          autoComplete="off"
          data-1p-ignore
          data-lpignore="true"
          name="hp_check"
          value={value}
          onChange={e => onChange(e.target.value)}
        />
      </label>
    </div>
  )
}
