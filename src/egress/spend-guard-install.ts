/** Side effect on import, so it can run before every other import. Does nothing unless SPEND_GUARD=on. */
import { installSpendGuard } from './spend-guard';

installSpendGuard({ service: 'repid-engine' });
