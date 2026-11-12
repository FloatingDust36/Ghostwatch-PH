import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AccountMenu } from './AccountMenu'

function menu(role: string | null = 'Administrator') {
  const onChangePassword = vi.fn()
  const onSignOut = vi.fn()
  render(
    <AccountMenu
      email="watcher@example.com"
      role={role}
      onChangePassword={onChangePassword}
      onSignOut={onSignOut}
    />,
  )
  const button = screen.getByRole('button', { name: /Account/ })
  return { button, onChangePassword, onSignOut }
}

it('shows the initial, and opens to the role, the email, and the two actions', () => {
  const { button, onSignOut } = menu()
  expect(button).toHaveTextContent('W')
  expect(button).toHaveAccessibleName('Account: Administrator, signed in as watcher@example.com')
  fireEvent.click(button)
  const opened = screen.getByRole('menu', { name: 'Account' })
  expect(opened).toHaveTextContent('Administrator')
  expect(opened).toHaveTextContent('Signed in as watcher@example.com')
  expect(screen.getByRole('menuitem', { name: 'Change password' })).toHaveFocus()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }))
  expect(onSignOut).toHaveBeenCalled()
  expect(screen.queryByRole('menu')).toBeNull()
})

it('works by keyboard: arrows move, Escape closes and returns to the button', () => {
  const { button, onChangePassword } = menu()
  fireEvent.keyDown(button, { key: 'ArrowDown' })
  const opened = screen.getByRole('menu')
  fireEvent.keyDown(opened, { key: 'ArrowDown' })
  expect(screen.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus()
  fireEvent.keyDown(opened, { key: 'ArrowDown' })
  expect(screen.getByRole('menuitem', { name: 'Change password' })).toHaveFocus()
  fireEvent.keyDown(opened, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(button).toHaveFocus()
  fireEvent.click(button)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Change password' }))
  expect(onChangePassword).toHaveBeenCalled()
})

it('closes on a click outside', () => {
  const { button } = menu(null)
  fireEvent.click(button)
  expect(screen.getByRole('menu')).toHaveTextContent('Watcher') // the role is still loading
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('menu')).toBeNull()
})
