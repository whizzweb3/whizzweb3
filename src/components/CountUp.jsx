import { useCountUp } from '../hooks/useCountUp.js';

export default function CountUp({ target, formatter, duration = 900 }) {
  const value = useCountUp(target, duration);
  return <>{formatter(value)}</>;
}
