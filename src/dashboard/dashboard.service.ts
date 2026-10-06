import { Injectable } from '@nestjs/common';

@Injectable()
export class DashboardService {
    getSummary() {
        return {
            users: 128,
            activeUsers: 37,
            requests: 8421,
            errors: 12,
        };
    }
}
