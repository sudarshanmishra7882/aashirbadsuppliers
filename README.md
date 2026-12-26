# Aashirbad Suppliers
### Unified E-Commerce, Content Management & Business Administration Platform

<p align="center">
  A custom-built digital business ecosystem that brings the entire online storefront and business operations under one centralized dashboard.
</p>

<p align="center">
  <a href="https://aashirbadsuppliers.com.np">Live Website</a> •
  <a href="https://sudarshanmishra.com.np">Developer Portfolio</a>
</p>

---

## Overview

**Aashirbad Suppliers** is a custom-developed e-commerce and business management platform designed to digitize and streamline wholesale business operations.

The platform goes beyond traditional e-commerce functionality by combining a customer-facing online storefront with a comprehensive administrative dashboard.

Its central feature is a **unified website management system** that allows administrators to control virtually the entire website from one place — including pages, content, images, products, banners, and business operations.

Rather than depending on developers to make routine website changes, business administrators can manage their digital presence independently through a centralized interface.

The system was designed around the actual operational needs of the business, transforming a traditional business workflow into an integrated digital platform.

## Core Features

### 1. Centralized Website Management Dashboard

The administrative dashboard acts as the central control system for the entire website.

Administrators can manage the customer-facing website without manually modifying application source code for routine updates.

**Website & Content Management**
- Create, edit, and manage website pages.
- Update website text, content, and sections.
- Manage page information and presentation.
- Upload, replace, and organize website images.
- Manage banners and promotional content.
- Update visual assets and website media.
- Maintain website content through a centralized interface.

**Complete Storefront Control**
- Manage product displays and catalog information.
- Update product images and descriptions.
- Control product pricing and availability.
- Maintain the website's customer-facing content.
- Manage the digital storefront from one dashboard.

### 2. E-Commerce System

A complete customer-facing shopping experience integrated with the administrative backend.

- Product catalog and browsing.
- Product categorization.
- Product details and descriptions.
- Shopping cart functionality.
- Order placement and processing.
- Product availability management.
- Integrated product and inventory information.

### 3. Product & Inventory Management

A centralized system for managing the business's product information and stock.

- Create and update product records.
- Manage product descriptions and pricing.
- Upload and manage product images.
- Organize product categories.
- Maintain inventory information.
- Manage product availability.

### 4. Order Management

Order operations are integrated into the administrative dashboard.

- View and manage customer orders.
- Monitor order information and status.
- Process incoming orders.
- Maintain centralized order records.
- Coordinate order operations with product information.

### 5. Media Management

Website visuals and media assets can be managed directly through the dashboard.

- Upload and replace images.
- Manage website banners and promotional visuals.
- Maintain product images.
- Update visual content without manually editing frontend source files.
- Centralize website media management.

### 6. Database Security & Access Control

The platform uses Supabase and PostgreSQL to provide structured data management and controlled database access.

Security-related implementation includes:

- PostgreSQL relational database.
- Supabase backend integration.
- Row-Level Security (RLS).
- RLS policies configured across 18 database tables.
- Controlled database access.
- Structured data relationships and management.

---

## Architecture

The platform integrates the storefront, administrative dashboard, application services, and database into a unified system.

```text
                    CUSTOMERS
                        |
                        v
              +-------------------+
              |  E-COMMERCE SITE  |
              |                   |
              | Product Catalog   |
              | Shopping Cart     |
              | Customer Orders   |
              +-------------------+
                        |
                        v
              +-------------------+
              | APPLICATION LAYER |
              |                   |
              | Business Logic    |
              | Data Operations   |
              | Backend Services  |
              +-------------------+
                        |
                        v
              +-------------------+
              |     SUPABASE      |
              |                   |
              | Authentication    |
              | Database Access   |
              | Backend Services  |
              +-------------------+
                        |
                        v
              +-------------------+
              |   POSTGRESQL DB   |
              |                   |
              | 18 RLS-Protected  |
              | Database Tables   |
              +-------------------+
                        ^
                        |
              +-------------------+
              | ADMIN DASHBOARD   |
              |                   |
              | Page Management   |
              | Content Management|
              | Media Management  |
              | Product Management|
              | Inventory         |
              | Order Management  |
              | Business Controls |
              +-------------------+
```

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React / Next.js |
| Backend | Node.js |
| Database | PostgreSQL |
| Backend Infrastructure | Supabase |
| Authentication | Supabase |
| Database Security | PostgreSQL RLS |

*The table describes the project's technology architecture; individual components may vary by deployed module.*

## Database & Data Migration

An important part of the development involved working with existing business data from an Odoo-based system.

The project involved adapting exported business information into a structured database environment suitable for the custom platform.

Key areas included:

- Importing and organizing existing business data.
- Structuring product and inventory records.
- Establishing relational database structures.
- Integrating business information into the application.
- Implementing access policies across 18 database tables.

## Design Philosophy

The platform was developed around three primary principles:

**1. Centralization**

All major website and business management operations should be accessible through one administrative interface.

**2. Independence**

Business administrators should be able to update website content, images, pages, and products without requiring a developer for routine changes.

**3. Integration**

The storefront, product catalog, inventory, orders, and administrative operations should function as parts of one connected system rather than isolated applications.

---

## Project Information

| Attribute | Details |
|---|---|
| Project Name | Aashirbad Suppliers |
| Project Type | Custom E-Commerce & Business Management Platform |
| Development | Custom-built |
| Client | Aashirbad Suppliers |
| Architecture | Full-stack Web Application |
| Database | PostgreSQL |
| Backend Infrastructure | Supabase |
| Website | [aashirbadsuppliers.com.np](https://aashirbadsuppliers.com.np) |
| Status | Ongoing Development |

## Developer

**Sudarshan Mishra**

Full-Stack Developer | Cybersecurity Enthusiast | AI & Software Engineering

- **Portfolio:** [sudarshanmishra.com.np](https://sudarshanmishra.com.np)
- **GitHub:** [github.com/sudarshanmishra7882](https://github.com/sudarshanmishra7882)

---

<p align="center">
  <b>Built to solve real business problems through software engineering.</b>
  <br/>
  Aashirbad Suppliers — One Platform. Complete Business Control.
</p>
