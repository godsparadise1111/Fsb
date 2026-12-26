import { Column, CreateDateColumn, Entity, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { UserPosition } from './user-position.entity';
import { UserRole } from './user-role.entity';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid') id: string;
@Column({ type: 'varchar', length: 120  }) firstName: string;
@Column({ type: 'varchar', length: 120  }) lastName: string;
@Column({ type: 'varchar', unique: true, length: 190  }) email: string;
@Column({ type: 'varchar', unique: true, length: 80  }) username: string;
@Column({ type: 'varchar', select: false, nullable: true, length: 255  }) passwordHash: string | null;
@Column({ type: 'boolean', default: true  }) isActive: boolean;
@Column({ type: 'varchar', nullable: true, length: 40  }) phone: string | null;
  @OneToMany(() => UserPosition, membership => membership.user) positions: UserPosition[];
  @OneToMany(() => UserRole, assignment => assignment.user) roles: UserRole[];
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}