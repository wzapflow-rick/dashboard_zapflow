import SignupPageContent from './signup-content';
import { isQuotaDirectStartEnabled } from '@/lib/quota-start-acquisition';
import { isOrderQuotaEnabled } from '@/lib/order-quota-enrollment';

export const dynamic = 'force-dynamic';

export default function SignupPage() {
  return <SignupPageContent quotaStart={isQuotaDirectStartEnabled()} quotaTrial={isOrderQuotaEnabled() && process.env.ZAPFLASH_QUOTA_PIX_ENABLED === 'true'} />;
}
