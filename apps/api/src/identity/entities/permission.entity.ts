import { Column, CreateDateColumn, Entity, ManyToMany, PrimaryGeneratedColumn } from 'typeorm';
import { Role } from './role.entity';

@Entity('permissions')
export class Permission {
  @PrimaryGeneratedColumn('uuid') id: string;
@Column({ type: 'varchar', unique: true, length: 120  }) code: string;
@Column({ type: 'varchar', length: 160  }) name: string;
@Column({ type: 'varchar', nullable: true, length: 500  }) description: string | null;
  @ManyToMany(() => Role, role => role.permissions) roles: Role[];
  @CreateDateColumn() createdAt: Date;
}