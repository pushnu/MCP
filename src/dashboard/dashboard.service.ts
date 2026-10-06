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
    getUsers() {
        return [
            {
                id: 1,
                name: 'Kim',
                status: 'online',
            },
            {
                id: 2,
                name: 'Lee',
                status: 'offline',
            },
            {
                id: 3,
                name: 'Park',
                status: 'online',
            },
        ];
    }
    getEvents() {
        return [
            {
                id: 1,
                type: 'login',
                message: 'Kim logged in',
            },
            {
                id: 2,
                type: 'request',
                message: 'API request received',
            },
            {
                id: 3,
                type: 'logout',
                message: 'Lee logged out',
            },
        ];
    }
}
