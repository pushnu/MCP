import { Controller, Get } from '@nestjs/common';
import {DashboardService} from './dashboard.service';

@Controller('dashboard')
export class DashboardController {  
    constructor(
        private readonly dashboardService: DashboardService,
    ) {}

    @Get('summary')
    getSummary() {
        return this.dashboardService.getSummary();
    }

    @Get('users')
    getUsers() {
        return this.dashboardService.getUsers();
    }

    @Get('events')
    getEvents() {
        return this.dashboardService.getEvents();
    }
}
