import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity()
export class HongmanMood {
    @PrimaryGeneratedColumn()
    id: number;

    @Column()
    emotion: string;

    @Column()
    imageUrl: string;

    @Column()
    comment: string;
}