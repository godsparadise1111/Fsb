import { Column, CreateDateColumn, Entity, JoinTable, ManyToMany, PrimaryGeneratedColumn } from 'typeorm';
import { Permission } from './permission.entity';

@Entity('roles')
export class Role {
  @PrimaryGeneratedColumn('uuid') id: string;
@Column({ type: 'varchar', unique: true, length: 80  }) code: string;
@Column({ type: 'varchar', length: 160  }) name: string;
@Column({ type: 'varchar', nullable: true, length: 500  }) description: string | null;
  // PLATFORM roles are reserved for platform operators; ordinary roles never gain global reach.
@Column({ type: 'varchar', length: 24, default: 'ORGANIZATION'  }) scope: 'PLATFORM' | 'ORGANIZATION';
@Column({ type: 'boolean', default: true  }) isActive: boolean;
  @ManyToMany(() => Permission, permission => permission.roles)
  @JoinTable({ name: 'role_permissions', joinColumn: { name: 'roleId', referencedColumnName: 'id' }, inverseJoinColumn: { name: 'permissionId', referencedColumnName: 'id' } })
  permissions: Permission[];
  @CreateDateColumn() createdAt: Date;
}