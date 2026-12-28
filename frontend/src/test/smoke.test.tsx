import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

function SmokeBadge({ label }: { label: string }) {
  return <div role="status">{label}</div>;
}

describe('Vitest jsdom infrastructure', () => {
  it('renders a React component and supports jest-dom matchers', () => {
    render(<SmokeBadge label="Vitest Ready" />);
    const status = screen.getByRole('status');
    expect(status).toBeInTheDocument();
    expect(status).toHaveTextContent('Vitest Ready');
  });
});
