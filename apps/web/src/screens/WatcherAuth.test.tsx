import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChoosePassword, SignIn } from './WatcherAuth'

// Supabase Auth, as a stand-in: the network calls the forms make (the real ones are tried by hand
// and in the browser tests).
const auth = {
  signInWithPassword: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
}
vi.mock('../api/supabase', () => ({ supabase: () => ({ auth }) }))

beforeEach(() => {
  for (const fn of Object.values(auth)) fn.mockReset()
})

describe('signing in', () => {
  it('shows and hides the password, and has placeholders', () => {
    render(<SignIn />)
    const password = screen.getByLabelText('Password', { exact: true })
    expect(password).toHaveAttribute('type', 'password')
    expect(screen.getByLabelText('Email')).toHaveAttribute('placeholder', 'you@example.com')
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }))
    expect(password).toHaveAttribute('type', 'text')
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }))
    expect(password).toHaveAttribute('type', 'password')
  })

  it('says so on the page when an email link no longer works', () => {
    render(<SignIn linkFailed />)
    expect(screen.getByRole('status')).toHaveTextContent('This email link no longer works.')
    fireEvent.click(screen.getByRole('button', { name: 'Forgot your password?' }))
    expect(screen.queryByText(/no longer works/)).toBeNull()
  })

  it('warns when Caps Lock is on', () => {
    render(<SignIn />)
    const password = screen.getByLabelText('Password', { exact: true })
    fireEvent(
      password,
      new KeyboardEvent('keyup', { key: 'A', bubbles: true, modifierCapsLock: true }),
    )
    expect(screen.getByText('Caps Lock is on.')).toBeInTheDocument()
    fireEvent(password, new KeyboardEvent('keyup', { key: 'a', bubbles: true }))
    expect(screen.queryByText('Caps Lock is on.')).toBeNull()
  })

  it('says when the email and password do not match', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { message: 'Invalid login credentials' } })
    render(<SignIn />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } })
    fireEvent.change(screen.getByLabelText('Password', { exact: true }), {
      target: { value: 'wrong' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('don’t match a watcher account')
  })

  it('sends a reset link, saying the same thing whether or not the email has an account', async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: null })
    render(<SignIn />)
    fireEvent.click(screen.getByRole('button', { name: 'Forgot your password?' }))
    expect(screen.queryByLabelText('Password', { exact: true })).toBeNull()
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send the link' }))
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument()
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('a@example.com', {
      redirectTo: `${window.location.origin}/watchers`,
    })
  })
})

describe('choosing a password', () => {
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } })

  it('ticks each rule as it is met, and saves only a good, matching password', async () => {
    auth.updateUser.mockResolvedValue({ error: null })
    const onDone = vi.fn()
    render(<ChoosePassword mode="invite" onDone={onDone} />)
    const rules = screen.getByRole('list', { name: 'Password rules' })
    const save = screen.getByRole('button', { name: 'Save password' })

    type('New password', 'bantay')
    expect(rules).toHaveTextContent('A small letter (a–z) (done)')
    expect(rules).toHaveTextContent('A capital letter (A–Z) (not yet)')
    expect(save).toBeDisabled()

    type('New password', 'Bantay#2026')
    expect(rules).not.toHaveTextContent('(not yet)')
    type('Type it again', 'Bantay#2025')
    expect(screen.getByText('The passwords don’t match.')).toBeInTheDocument()
    expect(save).toBeDisabled()

    type('Type it again', 'Bantay#2026')
    expect(screen.getByText('✓ The passwords match.')).toBeInTheDocument()
    fireEvent.click(save)
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'Bantay#2026' })
  })

  it.each([
    ['same_password', 'Your new password must be different from your current one.'],
    ['weak_password', 'That password is too weak.'],
  ])('says why Supabase refused it (%s), from its error code', async (code, message) => {
    auth.updateUser.mockResolvedValue({
      error: { code, message: 'New password should be different from the old password.' },
    })
    render(<ChoosePassword mode="recovery" onDone={() => {}} />)
    type('New password', 'Bantay#2026')
    type('Type it again', 'Bantay#2026')
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  })

  it('asks for the current password before changing it', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { message: 'Invalid login credentials' } })
    render(
      <ChoosePassword mode="change" email="a@example.com" onDone={() => {}} onCancel={() => {}} />,
    )
    type('Current password', 'not-it')
    type('New password', 'Bantay#2026')
    type('Type it again', 'Bantay#2026')
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('current password isn’t right')
    expect(auth.updateUser).not.toHaveBeenCalled()
  })
})
