import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { OrganizationUnit } from './organization-unit.entity';
@Entity('positions')
export class Position {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') organizationUnitId: string;
  @ManyToOne(() => OrganizationUnit, unit => unit.positions, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organizationUnitId' }) unit: OrganizationUnit;
  @Column({ type: 'varchar', length: 160 }) title: string;
  @Column({ type: 'varchar', length: 80 }) code: string;
  @Column({ type: 'boolean', default: true }) isActive: boolean;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}
