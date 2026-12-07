import { useAppState } from '../context/AppStateContext';

export interface PlaceholderPageProps {
  title: string;
  description: string;
}

export function PlaceholderPage({ title, description }: PlaceholderPageProps) {
  const { scenario } = useAppState();

  return (
    <section className="page-placeholder" aria-labelledby="page-heading">
      <h1 id="page-heading" className="page-placeholder-title">
        {title}
      </h1>
      <p className="page-placeholder-subtitle">
        {description} (Active scenario: <strong>{scenario}</strong>)
      </p>
    </section>
  );
}
