import { Logo } from '../components/Logo'
import { ThemeToggle } from '../components/ThemeToggle'
import { useTheme } from '../theme/useTheme'
import styles from './Placeholder.module.css'

/** Temporary home screen for the foundations step; the map screen replaces it. */
export function Placeholder() {
  const { theme, toggle } = useTheme()
  return (
    <main className={styles.page}>
      <div className={styles.panel}>
        <Logo size={64} />
        <h1 className={styles.title}>
          <span className={styles.ghost}>Ghost</span>Watch
        </h1>
        <p className={styles.note}>Foundations are in place. The map arrives next.</p>
        <ThemeToggle theme={theme} onToggle={toggle} />
      </div>
    </main>
  )
}
