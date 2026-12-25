import { ClinicStudio } from '@/components/clinic/ClinicStudio';
import { getAdaptionStatus } from '@/lib/adaption/client';
import { getPublicClinicalCases } from '@/lib/cases/catalog';

export const dynamic = 'force-dynamic';

export default function HomePage() {
  const publicCases = getPublicClinicalCases();
  const adaptionStatus = getAdaptionStatus();

  return <ClinicStudio cases={publicCases} initialStatus={adaptionStatus} />;
}
